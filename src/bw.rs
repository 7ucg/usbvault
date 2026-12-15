// Lokale Anbindung an das Bitwarden-CLI (`bw serve`, Vault Management API, Standard-Port 8087): nur LESEN, nur Loopback.
// Der Browser darf `bw serve` nicht direkt ansprechen (es blockiert Anfragen mit Origin-Header), daher ruft unser Server es auf.
// Hinweis: Die Endpunkte (/status, /unlock, /sync, /list/object/items|folders) folgen der veröffentlichten Vault Management API,
// wurden hier aber nur gegen einen Nachbau getestet, nicht gegen ein echtes Bitwarden.
use std::{
    io::{Read, Write},
    net::{SocketAddr, TcpStream},
    path::{Path, PathBuf},
    process::Command,
    time::Duration,
};

/// Das Bitwarden-CLI: zuerst neben dem Programm (tools/bw, tragbar auf dem Stick), sonst das im System-PATH.
pub struct Cli {
    pub path: PathBuf,
    pub bundled: bool,
}

pub fn find_cli(exe_dir: Option<&Path>) -> Cli {
    let name = format!("bw{}", std::env::consts::EXE_SUFFIX);
    if let Some(d) = exe_dir {
        for p in [d.join("tools").join(&name), d.join(&name)] {
            if p.is_file() {
                return Cli {
                    path: p,
                    bundled: true,
                };
            }
        }
    }
    Cli {
        path: PathBuf::from(name),
        bundled: false,
    }
}

/// Startet `bw`. Das mitgelieferte CLI legt seine Daten auf dem Stick ab (BITWARDENCLI_APPDATA_DIR), nicht auf dem fremden Rechner.
pub fn command(cli: &Cli, data_dir: &Path) -> Command {
    let mut c = Command::new(&cli.path);
    if cli.bundled {
        let _ = std::fs::create_dir_all(data_dir);
        c.env("BITWARDENCLI_APPDATA_DIR", data_dir);
    }
    c
}

/// Nur http(s)-Adressen ohne Leerzeichen/Steuerzeichen (landet als Argument bei `bw config server`).
pub fn valid_server(s: &str) -> bool {
    (s.starts_with("https://")
        || s.starts_with("http://localhost")
        || s.starts_with("http://127.0.0.1"))
        && s.len() < 200
        && !s.chars().any(|c| c.is_whitespace() || c.is_control())
}

/// E-Mail-Adresse für `bw login <email>`: keine Leerzeichen/Steuerzeichen, kein führendes '-' (Argument-Einschleusung).
pub fn valid_email(s: &str) -> bool {
    s.len() < 200
        && s.contains('@')
        && !s.starts_with('-')
        && !s.chars().any(|c| c.is_whitespace() || c.is_control())
}
/// Zwei-Faktor-Art: leer = keine, 0 = Authenticator-App, 1 = E-Mail, 3 = YubiKey (FIDO2/Duo kann das CLI nicht, dafür gibt es den API-Schlüssel).
pub fn valid_method(s: &str) -> bool {
    s.is_empty() || ["0", "1", "3"].contains(&s)
}
/// Ein Code ohne Zwei-Faktor-Art ist unzulässig: bw wertet ihn dann nicht aus, startet den Anmeldeweg neu und verschickt eine NEUE E-Mail
/// (der zuvor eingetippte Code wird damit ungültig).
pub fn code_needs_method(method: &str, code: &str) -> bool {
    !code.is_empty() && method.is_empty()
}
pub fn valid_code(s: &str) -> bool {
    s.len() <= 64 && s.chars().all(|c| c.is_ascii_alphanumeric())
}
/// SSO-Organisationskennung (leer = bw fragt nicht nach, nutzt die gespeicherte).
pub fn valid_identifier(s: &str) -> bool {
    s.len() <= 100
        && !s.starts_with('-')
        && s.chars()
            .all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c))
}

const MAX_RESPONSE: usize = 64 << 20;

/// Nur unprivilegierte Ports (kein Zugriff auf Systemdienste).
pub fn valid_port(p: u16) -> bool {
    p >= 1024
}

/// Dekodiert einen "Transfer-Encoding: chunked"-Rumpf.
fn dechunk(mut b: &[u8]) -> Option<Vec<u8>> {
    let mut out = vec![];
    loop {
        let nl = b.windows(2).position(|w| w == b"\r\n")?;
        let size = usize::from_str_radix(
            std::str::from_utf8(&b[..nl])
                .ok()?
                .split(';')
                .next()?
                .trim(),
            16,
        )
        .ok()?;
        b = &b[nl + 2..];
        if size == 0 {
            return Some(out);
        }
        out.extend_from_slice(b.get(..size)?);
        b = b.get(size + 2..)?;
    }
}

/// Einfacher HTTP/1.1-Aufruf an 127.0.0.1:`port`. Liefert (Statuscode, Rumpf).
pub fn call(
    port: u16,
    method: &str,
    path: &str,
    body: Option<&str>,
) -> Result<(u16, String), String> {
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    let mut s = TcpStream::connect_timeout(&addr, Duration::from_secs(2))
        .map_err(|_| format!("`bw serve` ist auf Port {port} nicht erreichbar. Starte es (bw serve --port {port}) und versuche es erneut."))?;
    // Erst den Besitzer genau dieser Verbindung prüfen, dann senden: kein Passwort an einen Prozess eines anderen Benutzers
    let client_port = s.local_addr().map(|a| a.port()).unwrap_or(0);
    if !crate::peer::peer_is_me(port, client_port, Duration::from_secs(2)) {
        return Err("Der Prozess auf diesem Port gehört nicht deinem Benutzer (oder konnte nicht geprüft werden). Es werden keine Daten gesendet.".into());
    }
    s.set_read_timeout(Some(Duration::from_secs(60))).ok();
    let payload = body.unwrap_or("");
    let req = format!(
        "{method} {path} HTTP/1.1\r\nHost: localhost:{port}\r\nAccept: application/json\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{payload}",
        payload.len()
    );
    s.write_all(req.as_bytes()).map_err(|e| e.to_string())?;
    let mut raw = vec![];
    s.take(MAX_RESPONSE as u64)
        .read_to_end(&mut raw)
        .map_err(|e| e.to_string())?;
    let split = raw
        .windows(4)
        .position(|w| w == b"\r\n\r\n")
        .ok_or("ungültige Antwort von bw serve")?;
    let head = String::from_utf8_lossy(&raw[..split]).to_string();
    let status: u16 = head
        .split_whitespace()
        .nth(1)
        .and_then(|c| c.parse().ok())
        .ok_or("ungültiger Statuscode")?;
    let rest = &raw[split + 4..];
    let chunked = head.lines().any(|l| {
        l.to_ascii_lowercase().starts_with("transfer-encoding:")
            && l.to_ascii_lowercase().contains("chunked")
    });
    let body = if chunked {
        dechunk(rest).ok_or("ungültige Chunk-Antwort")?
    } else {
        rest.to_vec()
    };
    Ok((status, String::from_utf8_lossy(&body).to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn chunked_bodies_are_decoded() {
        assert_eq!(
            dechunk(b"5\r\nhello\r\n6;ext=1\r\n world\r\n0\r\n\r\n").unwrap(),
            b"hello world"
        );
        assert_eq!(dechunk(b"0\r\n\r\n").unwrap(), b"");
        assert!(dechunk(b"zz\r\nabc").is_none(), "kaputte Größe");
        assert!(dechunk(b"9\r\nkurz\r\n").is_none(), "zu kurz");
    }

    #[test]
    fn finds_cli_next_to_program_and_validates_server() {
        let d = std::env::temp_dir().join(format!("uv-cli-{}", std::process::id()));
        std::fs::create_dir_all(d.join("tools")).unwrap();
        assert!(!find_cli(Some(&d)).bundled, "nichts da → System-PATH");
        let name = format!("bw{}", std::env::consts::EXE_SUFFIX);
        std::fs::write(d.join("tools").join(&name), b"x").unwrap();
        let c = find_cli(Some(&d));
        assert!(c.bundled && c.path.ends_with(format!("tools/{name}")));
        let _ = std::fs::remove_dir_all(&d);
        assert!(
            valid_server("https://vault.bitwarden.eu") && valid_server("http://localhost:8080")
        );
        assert!(
            !valid_server("ftp://x")
                && !valid_server("https://a b")
                && !valid_server("https://x\n--evil")
                && !valid_server("http://evil.example")
        );
    }

    #[test]
    fn login_inputs_are_validated() {
        assert!(
            valid_email("a@b.de")
                && !valid_email("ab.de")
                && !valid_email("-x@b.de")
                && !valid_email("a b@c.de")
                && !valid_email("a@b\n.de")
        );
        assert!(
            valid_method("")
                && valid_method("0")
                && valid_method("1")
                && valid_method("3")
                && !valid_method("2")
                && !valid_method("1 --evil")
        );
        assert!(
            valid_code("") && valid_code("249213") && !valid_code("12 34") && !valid_code("--x")
        );
        assert!(
            valid_identifier("")
                && valid_identifier("meine-firma_1")
                && !valid_identifier("-evil")
                && !valid_identifier("a b")
                && !valid_identifier("a/b")
        );
    }

    #[test]
    fn only_unprivileged_ports() {
        assert!(!valid_port(22) && !valid_port(80) && valid_port(8087));
    }

    #[test]
    fn talks_to_a_local_server_and_reports_missing_one() {
        use std::net::TcpListener;
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = l.local_addr().unwrap().port();
        let t = std::thread::spawn(move || {
            let (mut c, _) = l.accept().unwrap();
            let mut buf = [0u8; 2048];
            let n = c.read(&mut buf).unwrap();
            let req = String::from_utf8_lossy(&buf[..n]).to_string();
            assert!(
                req.starts_with("POST /unlock HTTP/1.1")
                    && req.contains("Host: localhost:")
                    && !req.to_lowercase().contains("origin:")
            );
            c.write_all(b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n4\r\n{\"a\"\r\n3\r\n:1}\r\n0\r\n\r\n").unwrap();
        });
        let (code, body) = call(port, "POST", "/unlock", Some("{\"password\":\"x\"}")).unwrap();
        t.join().unwrap();
        assert_eq!((code, body.as_str()), (200, "{\"a\":1}"));
        assert!(
            call(port, "GET", "/status", None)
                .unwrap_err()
                .contains("nicht erreichbar")
        );
    }
}
