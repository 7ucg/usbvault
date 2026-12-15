// `usbvault setup`: USB-Stick (nur Linux) neu aufsetzen: GPT + exFAT (Label USBVAULT), Programm nach usbvault/ kopieren.
// Der Tresor selbst entsteht beim ersten Start; seine Verschlüsselung ist plattformunabhängig (kein LUKS nötig).
// Sicherheitsnetz: nur Disks mit TRAN=usb, nie wenn System-Mounts darauf liegen, Eingabe von Gerätepfad + FORMATIEREN.
use serde_json::Value;
use std::{
    fs,
    io::{self, Write},
    path::PathBuf,
    process::Command,
};

#[derive(Debug, PartialEq)]
struct Disk {
    path: String,
    size: u64,
    model: String,
    parts: Vec<(String, String, Vec<String>)>, // (Pfad, Label, Mountpoints)
}

impl Disk {
    fn mounts(&self) -> Vec<&String> {
        self.parts.iter().flat_map(|p| &p.2).collect()
    }
}

/// Wertet `lsblk -J -b -o NAME,PATH,SIZE,TRAN,MODEL,TYPE,LABEL,MOUNTPOINTS` aus. System-Disks fallen heraus.
fn parse_lsblk(j: &Value) -> Vec<Disk> {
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
        let mut parts: Vec<_> = kids
            .iter()
            .map(|c| (s(c, "path"), s(c, "label"), mounts(c)))
            .collect();
        if kids.is_empty() {
            parts.push((s(d, "path"), s(d, "label"), mounts(d))); // Stick ohne Partitionstabelle
        }
        let disk = Disk {
            path: s(d, "path"),
            size: d["size"].as_u64().unwrap_or(0),
            model: s(d, "model"),
            parts,
        };
        if disk.mounts().iter().any(|m| system.contains(&m.as_str())) {
            continue;
        }
        out.push(disk);
    }
    out
}

fn list_usb() -> Result<Vec<Disk>, String> {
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
    Ok(parse_lsblk(&j))
}

fn gb(b: u64) -> String {
    format!("{:.1} GB", b as f64 / 1e9)
}

fn ask(q: &str) -> String {
    print!("{q}");
    let _ = io::stdout().flush();
    let mut s = String::new();
    let _ = io::stdin().read_line(&mut s);
    s.trim().to_string()
}

fn partition_of(dev: &str) -> String {
    if dev.ends_with(|c: char| c.is_ascii_digit()) {
        format!("{dev}p1")
    } else {
        format!("{dev}1")
    }
}

fn run_cmd(dry: bool, prog: &str, args: &[&str]) -> Result<String, String> {
    println!("  $ {prog} {}", args.join(" "));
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

pub fn run(args: &[String]) {
    if !cfg!(target_os = "linux") {
        println!(
            "Setup ist bisher nur unter Linux umgesetzt.\nWindows: Stick im Explorer rechtsklicken → Formatieren → exFAT, dann Ordner 'usbvault' mit usbvault.exe darauf kopieren."
        );
        return;
    }
    let (dry, list_only) = (
        args.iter().any(|a| a == "--dry-run"),
        args.iter().any(|a| a == "--list"),
    );
    if let Err(e) = run_linux(dry, list_only) {
        eprintln!("Abbruch: {e}");
        std::process::exit(1);
    }
}

fn run_linux(dry: bool, list_only: bool) -> Result<(), String> {
    let disks = list_usb()?;
    if disks.is_empty() {
        return Err("kein USB-Stick gefunden".into());
    }
    println!("Gefundene USB-Sticks:\n");
    for (i, d) in disks.iter().enumerate() {
        println!("  [{}] {}  {}  {}", i + 1, d.path, gb(d.size), d.model);
        for (p, label, m) in &d.parts {
            println!("      {p}  \"{label}\"  {}", m.join(", "));
            for mp in m {
                let names: Vec<String> = fs::read_dir(mp)
                    .into_iter()
                    .flatten()
                    .flatten()
                    .map(|e| e.file_name().to_string_lossy().into_owned())
                    .take(12)
                    .collect();
                println!(
                    "        Inhalt: {}",
                    if names.is_empty() {
                        "(leer)".into()
                    } else {
                        names.join(", ")
                    }
                );
            }
        }
    }
    if list_only {
        return Ok(());
    }

    // Programm vorab in den RAM lesen: so darf der Stick, auf dem es evtl. liegt, gelöscht werden
    let me = std::env::current_exe().map_err(|e| e.to_string())?;
    let mut payload: Vec<(&str, Vec<u8>)> = vec![(
        "usbvault-linux.com",
        fs::read(&me).map_err(|e| e.to_string())?,
    )];
    if let Ok(exe) = fs::read(me.with_file_name("usbvault.exe")) {
        payload.push(("usbvault.exe", exe));
    }

    println!(
        "\nACHTUNG: Beim Formatieren wird der gesamte Stick GELÖSCHT. Das lässt sich nicht rückgängig machen."
    );
    let n: usize = ask("Nummer des Sticks (Enter = abbrechen): ")
        .parse()
        .unwrap_or(0);
    let d = n
        .checked_sub(1)
        .and_then(|i| disks.get(i))
        .ok_or("abgebrochen")?;
    // Läuft das Programm vom Stick selbst, ließe er sich nicht aushängen
    if d.mounts().iter().any(|m| me.starts_with(m.as_str())) {
        return Err("Programm läuft vom Stick selbst. Starte 'setup' von der Festplatte (Kopie des Programms im Home-Ordner).".into());
    }
    if ask(&format!(
        "Zur Bestätigung den Gerätepfad eintippen ({}): ",
        d.path
    )) != d.path
    {
        return Err("Gerätepfad stimmt nicht – abgebrochen".into());
    }
    if ask("Zum Löschen und Formatieren FORMATIEREN eintippen: ") != "FORMATIEREN" {
        return Err("abgebrochen".into());
    }

    println!(
        "\n{}",
        if dry {
            "Trockenlauf (nichts wird verändert):"
        } else {
            "Los geht's:"
        }
    );
    for (p, _, m) in &d.parts {
        if !m.is_empty() {
            run_cmd(dry, "udisksctl", &["unmount", "-b", p])?;
        }
    }
    let part = partition_of(&d.path);
    run_cmd(
        dry,
        "pkexec",
        &["sh", "-c", FORMAT_SCRIPT, "sh", &d.path, &part],
    )?;
    let out = run_cmd(dry, "udisksctl", &["mount", "-b", &part])?;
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
    println!("  Programm nach {} kopieren", target.display());
    if !dry {
        fs::create_dir_all(&target).map_err(|e| e.to_string())?;
        for (name, bytes) in &payload {
            fs::write(target.join(name), bytes).map_err(|e| e.to_string())?;
        }
        let _ = Command::new("sync").status();
    }
    println!(
        "\nFertig. Starte {}/usbvault-linux.com – beim ersten Start legst du dein Master-Passwort fest und erhältst deinen Recovery-Key.",
        target.display()
    );
    Ok(())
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
        assert_eq!(d[0].parts[0].2, vec!["/run/media/u/Baron"]);
    }

    #[test]
    fn partition_names() {
        assert_eq!(partition_of("/dev/sdc"), "/dev/sdc1");
        assert_eq!(partition_of("/dev/mmcblk0"), "/dev/mmcblk0p1");
    }
}
