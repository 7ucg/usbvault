// Auf welchem Laufwerk liegt der Tresor-Ordner? Ein NEUER Tresor darf nur auf einem USB-Wechseldatenträger (Stick) entstehen,
// nie auf einer fest eingebauten SSD/HDD (und auch nicht auf einer externen USB-Festplatte/SSD).
//   Linux:   Mount → Blockgerät → /sys: Bus "usbN" im Gerätepfad UND removable=1
//   Windows: GetDriveType == DRIVE_REMOVABLE
//   sonst:   nicht unterstützt → abgelehnt (sicherer Standard)
// Entwickler-Notausgang: USBVAULT_ALLOW_ANY_DRIVE=1 (für Tests); nicht über die Oberfläche erreichbar.
use serde::Serialize;
use std::path::{Path, PathBuf};

#[derive(Clone, Debug, Serialize)]
pub struct Drive {
    pub ok: bool,
    pub kind: String,   // Klartext für die Oberfläche
    pub device: String, // z. B. /dev/sdc1
}

impl Drive {
    fn new(ok: bool, kind: &str, device: &str) -> Drive {
        Drive {
            ok,
            kind: kind.into(),
            device: device.into(),
        }
    }
    #[cfg(test)]
    pub fn allow_for_tests() -> Drive {
        Drive::new(true, "Test", "")
    }
}

/// Bewertung aus Sysfs-Pfad und removable-Flag (rein, gut testbar; nur unter Linux produktiv genutzt).
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
fn classify(sys_path: &str, removable: bool) -> (bool, &'static str) {
    let usb = sys_path
        .split('/')
        .any(|c| c.len() > 3 && c.starts_with("usb") && c[3..].chars().all(|d| d.is_ascii_digit()));
    match (usb, removable) {
        (true, true) => (true, "USB-Stick"),
        (true, false) => (
            false,
            "externe USB-Festplatte/SSD (kein Wechseldatenträger)",
        ),
        _ => (
            false,
            "fest eingebaute Festplatte/SSD oder anderes Laufwerk",
        ),
    }
}

pub fn check(dir: &Path) -> Drive {
    if std::env::var("USBVAULT_ALLOW_ANY_DRIVE").as_deref() == Ok("1") {
        return Drive::new(true, "Entwicklermodus (Laufwerkprüfung aus)", "");
    }
    platform(dir)
}

/// Nächster vorhandener Elternordner (der Tresor-Ordner selbst existiert beim ersten Start noch nicht).
fn existing(p: &Path) -> PathBuf {
    let mut p = p.to_path_buf();
    while !p.exists() && p.pop() {}
    std::fs::canonicalize(&p).unwrap_or(p)
}

#[cfg(target_os = "linux")]
fn platform(dir: &Path) -> Drive {
    use std::fs;
    // \040-Escapes in mountinfo (Leerzeichen im Pfad) auflösen
    let unescape = |s: &str| {
        let mut out = String::new();
        let mut it = s.chars().peekable();
        while let Some(c) = it.next() {
            if c == '\\' {
                let oct: String = (0..3)
                    .filter_map(|_| it.next_if(|d| d.is_digit(8)))
                    .collect();
                out.push(u8::from_str_radix(&oct, 8).map(char::from).unwrap_or('\\'));
            } else {
                out.push(c);
            }
        }
        out
    };
    let path = existing(dir);
    let mi = fs::read_to_string("/proc/self/mountinfo").unwrap_or_default();
    // Längster passender Mountpoint gewinnt
    let mut best: Option<(usize, String)> = None;
    for l in mi.lines() {
        let Some((pre, post)) = l.split_once(" - ") else {
            continue;
        };
        let (Some(mp), Some(src)) = (pre.split(' ').nth(4), post.split(' ').nth(1)) else {
            continue;
        };
        let mp = unescape(mp);
        if path.starts_with(&mp) && best.as_ref().is_none_or(|b| mp.len() >= b.0) {
            best = Some((mp.len(), unescape(src)));
        }
    }
    let Some((_, src)) = best else {
        return Drive::new(false, "Laufwerk nicht erkennbar", "");
    };
    if !src.starts_with("/dev/") {
        return Drive::new(
            false,
            "kein Datenträger (z. B. RAM-Disk oder Netzlaufwerk)",
            &src,
        );
    }
    let Ok(dev) = fs::canonicalize(&src) else {
        return Drive::new(false, "Laufwerk nicht erkennbar", &src);
    };
    let name = dev
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    let Ok(sys) = fs::canonicalize(format!("/sys/class/block/{name}")) else {
        return Drive::new(false, "Laufwerk nicht erkennbar", &src);
    };
    // Partition → Eltern-Disk trägt das removable-Flag
    let disk = if sys.join("partition").exists() {
        sys.parent().unwrap_or(&sys).to_path_buf()
    } else {
        sys.clone()
    };
    let removable = fs::read_to_string(disk.join("removable")).is_ok_and(|s| s.trim() == "1");
    let (ok, kind) = classify(&sys.to_string_lossy(), removable);
    Drive::new(ok, kind, &dev.to_string_lossy())
}

#[cfg(windows)]
fn platform(dir: &Path) -> Drive {
    unsafe extern "system" {
        fn GetDriveTypeW(root: *const u16) -> u32;
    }
    let p = existing(dir).to_string_lossy().into_owned();
    let p = p.trim_start_matches(r"\\?\");
    let Some(letter) = p
        .chars()
        .next()
        .filter(|c| c.is_ascii_alphabetic() && p[1..].starts_with(':'))
    else {
        return Drive::new(false, "kein lokales Laufwerk (z. B. Netzwerkpfad)", p);
    };
    let root: Vec<u16> = format!("{letter}:\\").encode_utf16().chain([0]).collect();
    let kind = unsafe { GetDriveTypeW(root.as_ptr()) };
    let dev = format!("{letter}:");
    match kind {
        2 => Drive::new(true, "USB-Stick / Wechseldatenträger", &dev),
        3 => Drive::new(
            false,
            "fest eingebaute Festplatte/SSD (oder externe USB-Festplatte)",
            &dev,
        ),
        4 => Drive::new(false, "Netzlaufwerk", &dev),
        _ => Drive::new(false, "kein Wechseldatenträger", &dev),
    }
}

#[cfg(not(any(target_os = "linux", windows)))]
fn platform(_: &Path) -> Drive {
    Drive::new(
        false,
        "Laufwerkprüfung auf diesem System nicht unterstützt",
        "",
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    const USB: &str = "/sys/devices/pci0000:00/0000:00:14.0/usb1/1-2/1-2:1.0/host6/target6:0:0/6:0:0:0/block/sdc/sdc1";
    const SATA: &str =
        "/sys/devices/pci0000:00/0000:00:17.0/ata1/host0/target0:0:0/0:0:0:0/block/sda/sda1";

    #[test]
    fn only_removable_usb_is_allowed() {
        assert_eq!(classify(USB, true), (true, "USB-Stick"));
        assert!(!classify(USB, false).0, "externe USB-Platte ist kein Stick");
        assert!(!classify(SATA, false).0, "interne SSD/HDD");
        assert!(
            !classify(SATA, true).0,
            "removable allein reicht nicht (SD-Leser, eSATA …)"
        );
        assert!(
            !classify("/sys/devices/virtual/block/dm-0", false).0,
            "LVM/Crypt"
        );
        assert!(
            !classify("/sys/devices/pci0000:00/usbfoo/block/sdb", true).0,
            "nur echte usbN-Busse zählen"
        );
    }

    #[test]
    fn non_block_and_missing_paths_are_refused() {
        // /dev/shm ist tmpfs → kein Datenträger; ein nicht existierender Pfad fällt auf einen vorhandenen Elternordner zurück
        let d = platform(Path::new("/dev/shm/usbvault-test/nicht/da"));
        if cfg!(target_os = "linux") {
            assert!(!d.ok, "{d:?}");
        }
    }
}
