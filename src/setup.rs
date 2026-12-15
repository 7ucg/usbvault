// USB-Stick einrichten (nur Linux), bedient aus der GUI: GPT + exFAT (Label USBVAULT), Programm nach usbvault/ kopieren.
// Der Tresor selbst entsteht beim ersten Start; seine Verschlüsselung ist plattformunabhängig (kein LUKS nötig).
// Sicherheitsnetz: nur Disks mit TRAN=usb, nie wenn System-Mounts darauf liegen, nie der Stick, von dem das Programm läuft,
// Formatieren braucht das polkit-Passwort-Fenster des Systems (pkexec) plus die Bestätigung in der GUI.
use serde::Serialize;
use serde_json::Value;
use std::{fs, path::PathBuf, process::Command};

#[derive(Debug, PartialEq, Serialize)]
pub struct Part {
    pub path: String,
    pub label: String,
    pub mounts: Vec<String>,
}

#[derive(Debug, PartialEq, Serialize)]
pub struct Stick {
    pub path: String,
    pub size: u64,
    pub model: String,
    pub parts: Vec<Part>,
    pub contents: Vec<String>, // Ausschnitt der Dateien, die beim Formatieren verloren gehen
    pub is_self: bool,         // Programm läuft von diesem Stick
}

impl Stick {
    fn mounts(&self) -> impl Iterator<Item = &String> {
        self.parts.iter().flat_map(|p| &p.mounts)
    }
}

/// Wertet `lsblk -J -b -o NAME,PATH,SIZE,TRAN,MODEL,TYPE,LABEL,MOUNTPOINTS` aus. System-Disks fallen heraus.
fn parse_lsblk(j: &Value) -> Vec<Stick> {
    let system = [
        "/",
        "/boot",
        "/boot/efi",
        "/home",
        "/usr",
        "/var",
        "/etc",
        "[SWAP]",
    ];
    let s = |v: &Value, k: &str| v[k].as_str().unwrap_or("").trim().to_string();
    let mounts = |v: &Value| -> Vec<String> {
        v["mountpoints"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|m| m.as_str().map(String::from))
            .collect()
    };
    let mut out = vec![];
    for d in j["blockdevices"].as_array().into_iter().flatten() {
        if s(d, "type") != "disk" || s(d, "tran") != "usb" {
            continue;
        }
        let kids: Vec<&Value> = d["children"].as_array().into_iter().flatten().collect();
        let mut parts: Vec<Part> = kids
            .iter()
            .map(|c| Part {
                path: s(c, "path"),
                label: s(c, "label"),
                mounts: mounts(c),
            })
            .collect();
        if kids.is_empty() {
            parts.push(Part {
                path: s(d, "path"),
                label: s(d, "label"),
                mounts: mounts(d),
            }); // Stick ohne Partitionstabelle
        }
        let stick = Stick {
            path: s(d, "path"),
            size: d["size"].as_u64().unwrap_or(0),
            model: s(d, "model"),
            parts,
            contents: vec![],
            is_self: false,
        };
        if stick.mounts().any(|m| system.contains(&m.as_str())) {
            continue;
        }
        out.push(stick);
    }
    out
}

pub fn sticks() -> Result<Vec<Stick>, String> {
    if !cfg!(target_os = "linux") {
        return Err("Die Stick-Einrichtung gibt es bisher nur unter Linux.".into());
    }
    let o = Command::new("lsblk")
        .args([
            "-J",
            "-b",
            "-o",
            "NAME,PATH,SIZE,TRAN,MODEL,TYPE,LABEL,MOUNTPOINTS",
        ])
        .output()
        .map_err(|e| format!("lsblk fehlt: {e}"))?;
    let j: Value =
        serde_json::from_slice(&o.stdout).map_err(|e| format!("lsblk-Ausgabe unlesbar: {e}"))?;
    let me = std::env::current_exe().unwrap_or_default();
    let mut list = parse_lsblk(&j);
    for st in &mut list {
        let mounts: Vec<String> = st.mounts().cloned().collect();
        st.is_self = mounts.iter().any(|m| me.starts_with(m));
        st.contents = mounts
            .iter()
            .flat_map(|m| fs::read_dir(m).into_iter().flatten().flatten())
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .filter(|n| !n.starts_with(".Trash"))
            .take(12)
            .collect();
    }
    Ok(list)
}

/// Programme, die Dateien/Ordner unter `mounts` offen halten (Arbeitsordner, Programmdatei, offene Dateien). Nur Linux (/proc).
fn busy_by(mounts: &[String]) -> Vec<String> {
    let under = |p: PathBuf| mounts.iter().any(|m| p.starts_with(m));
    let mut out = vec![];
    for e in fs::read_dir("/proc").into_iter().flatten().flatten() {
        let name = e.file_name().to_string_lossy().into_owned();
        if !name.chars().all(|c| c.is_ascii_digit()) {
            continue;
        }
        let p = e.path();
        let hit = ["cwd", "exe"]
            .iter()
            .any(|l| fs::read_link(p.join(l)).is_ok_and(&under))
            || fs::read_dir(p.join("fd"))
                .into_iter()
                .flatten()
                .flatten()
                .any(|f| fs::read_link(f.path()).is_ok_and(&under));
        if hit {
            let comm = fs::read_to_string(p.join("comm")).unwrap_or_default();
            out.push(format!("{} (PID {name})", comm.trim()));
        }
    }
    out
}

fn partition_of(dev: &str) -> String {
    if dev.ends_with(|c: char| c.is_ascii_digit()) {
        format!("{dev}p1")
    } else {
        format!("{dev}1")
    }
}

fn run_cmd(log: &mut Vec<String>, dry: bool, prog: &str, args: &[&str]) -> Result<String, String> {
    let shown: Vec<&str> = args
        .iter()
        .map(|a| if a.contains('\n') { "<script>" } else { *a })
        .collect();
    log.push(format!("{prog} {}", shown.join(" ")));
    if dry {
        return Ok(String::new());
    }
    let o = Command::new(prog)
        .args(args)
        .output()
        .map_err(|e| format!("{prog}: {e}"))?;
    if !o.status.success() {
        return Err(format!(
            "{prog} fehlgeschlagen: {}",
            String::from_utf8_lossy(&o.stderr).trim()
        ));
    }
    Ok(String::from_utf8_lossy(&o.stdout).to_string())
}

const FORMAT_SCRIPT: &str = r#"set -e
DEV="$1"; PART="$2"
wipefs -a "$DEV"
parted -s "$DEV" mklabel gpt mkpart USBVAULT 1MiB 100%
udevadm settle
for i in $(seq 1 20); do [ -b "$PART" ] && break; sleep 0.5; done
mkfs.exfat -L USBVAULT "$PART""#;

/// Formatiert den Stick `dev` (exFAT, GPT) und installiert das Programm. `dry` führt nichts aus, sondern protokolliert nur.
pub fn format_install(dev: &str, dry: bool) -> Result<Vec<String>, String> {
    let list = sticks()?;
    let d = list
        .iter()
        .find(|s| s.path == dev)
        .ok_or("Das ist kein erkannter USB-Stick (oder ein System-Laufwerk).")?;
    if d.is_self {
        return Err("Das Programm läuft von diesem Stick selbst. Kopiere es auf die Festplatte, starte es dort und richte den Stick dann ein.".into());
    }
    // Programm vorab in den RAM lesen
    let me = std::env::current_exe().map_err(|e| e.to_string())?;
    let mut payload: Vec<(&str, Vec<u8>)> = vec![(
        "usbvault-linux.com",
        fs::read(&me).map_err(|e| e.to_string())?,
    )];
    // Programme für andere Systeme, falls neben diesem Programm vorhanden (macOS-Dateien entstehen nur per CI-Build)
    for name in ["usbvault.exe", "usbvault-macos-arm64", "usbvault-macos-x64"] {
        if let Ok(bytes) = fs::read(me.with_file_name(name)) {
            payload.push((name, bytes));
        }
    }

    let mut log = vec![];
    for p in d.parts.iter().filter(|p| !p.mounts.is_empty()) {
        if let Err(e) = run_cmd(&mut log, dry, "udisksctl", &["unmount", "-b", &p.path]) {
            let busy = busy_by(&p.mounts);
            return Err(if busy.is_empty() {
                e
            } else {
                format!(
                    "Der Stick wird noch benutzt von: {}. Beende diese Programme und versuche es erneut. Es wurde nichts verändert.",
                    busy.join(", ")
                )
            });
        }
    }
    let part = partition_of(&d.path);
    run_cmd(
        &mut log,
        dry,
        "pkexec",
        &["sh", "-c", FORMAT_SCRIPT, "sh", &d.path, &part],
    )?;
    let out = run_cmd(&mut log, dry, "udisksctl", &["mount", "-b", &part])?;
    let mnt = if dry {
        PathBuf::from("/run/media/<user>/USBVAULT")
    } else {
        PathBuf::from(
            out.split(" at ")
                .nth(1)
                .ok_or("Einhängepunkt nicht erkannt")?
                .trim()
                .trim_end_matches('.'),
        )
    };
    let target = mnt.join("usbvault");
    log.push(format!(
        "Programm und START-HIER.html nach {} kopieren",
        mnt.display()
    ));
    if !dry {
        fs::create_dir_all(&target).map_err(|e| e.to_string())?;
        for (name, bytes) in &payload {
            fs::write(target.join(name), bytes).map_err(|e| e.to_string())?;
        }
        // Startseite im Wurzelordner des Sticks: erkennt das Betriebssystem und zeigt die passenden Schritte
        fs::write(
            mnt.join("START-HIER.html"),
            include_str!("../assets/START-HIER.html"),
        )
        .map_err(|e| e.to_string())?;
        let _ = Command::new("sync").status();
    }
    log.push(format!("Fertig: {}", target.display()));
    Ok(log)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lsblk_only_usb_and_never_system() {
        let j: Value = serde_json::from_str(
            r#"{"blockdevices":[
              {"path":"/dev/sda","size":500,"tran":"sata","type":"disk","mountpoints":[null],"children":[{"path":"/dev/sda1","label":"x","mountpoints":["/home"]}]},
              {"path":"/dev/sdc","size":234,"tran":"usb","model":"Stick ","type":"disk","mountpoints":[null],"children":[{"path":"/dev/sdc1","label":"Baron","mountpoints":["/run/media/u/Baron"]}]},
              {"path":"/dev/sdd","size":9,"tran":"usb","type":"disk","mountpoints":[null],"children":[{"path":"/dev/sdd1","label":"evil","mountpoints":["/boot"]}]}
            ]}"#,
        )
        .unwrap();
        let d = parse_lsblk(&j);
        assert_eq!(d.len(), 1, "nur der USB-Stick ohne System-Mount");
        assert_eq!(
            (d[0].path.as_str(), d[0].model.as_str()),
            ("/dev/sdc", "Stick")
        );
        assert_eq!(d[0].parts[0].mounts, vec!["/run/media/u/Baron"]);
    }

    #[test]
    fn partition_names() {
        assert_eq!(partition_of("/dev/sdc"), "/dev/sdc1");
        assert_eq!(partition_of("/dev/mmcblk0"), "/dev/mmcblk0p1");
    }

    #[test]
    fn busy_detection_finds_own_process() {
        // Dieser Testprozess hat den Arbeitsordner offen → muss als Blockierer auftauchen
        let cwd = std::env::current_dir()
            .unwrap()
            .to_string_lossy()
            .into_owned();
        assert!(!busy_by(&[cwd]).is_empty());
        assert!(busy_by(&["/nicht/vorhanden/xyz".into()]).is_empty());
    }
}
