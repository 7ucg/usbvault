// Lokale Anbindung an das Bitwarden-CLI (`bw serve`, Vault Management API, Standard-Port 8087): nur LESEN, nur Loopback.
// Der Browser darf `bw serve` nicht direkt ansprechen (es blockiert Anfragen mit Origin-Header), daher ruft unser Server es auf.
// Hinweis: Die Endpunkte (/status, /unlock, /sync, /list/object/items|folders) folgen der veröffentlichten Vault Management API,
// wurden hier aber nur gegen einen Nachbau getestet, nicht gegen ein echtes Bitwarden.
use std::{
    io::{Read, Write},
    net::{SocketAddr, TcpStream},
    time::Duration,
};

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
