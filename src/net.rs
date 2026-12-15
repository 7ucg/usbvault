// Optionaler Zugriff aus dem lokalen Netzwerk: HTTPS mit selbst erzeugtem Zertifikat.
// HTTPS ist Pflicht: Passwörter dürfen nicht im Klartext durchs WLAN, und Browser stellen Web Crypto
// (2FA-Codes) und die Zwischenablage nur in "sicheren Kontexten" bereit, nicht für http://192.168.x.x.
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{HashMap, VecDeque};
use std::io::{self, Read, Write};
use std::net::{IpAddr, Ipv4Addr, Shutdown, SocketAddr, TcpListener, TcpStream, UdpSocket};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

/// Nur Adressen aus privaten Netzen (RFC 1918, Link-Local, ULA) oder Loopback. Alles andere (z. B. per Portweiterleitung) wird abgewiesen.
pub fn is_private(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(a) => a.is_private() || a.is_loopback() || a.is_link_local(),
        IpAddr::V6(a) => {
            let s = a.segments()[0];
            a.is_loopback() || (s & 0xfe00) == 0xfc00 || (s & 0xffc0) == 0xfe80
        }
    }
}

/// Hauptadresse im LAN: Der Kernel wählt beim "Verbinden" eines UDP-Sockets die Ausgangsadresse. Es werden keine Pakete gesendet.
fn primary_ip() -> Option<Ipv4Addr> {
    let s = UdpSocket::bind("0.0.0.0:0").ok()?;
    s.connect("192.0.2.1:9").ok()?;
    match s.local_addr().ok()?.ip() {
        IpAddr::V4(a) if !a.is_loopback() && !a.is_unspecified() => Some(a),
        _ => None,
    }
}

/// Lokale IPv4-Adressen aus /proc/net/fib_trie (Linux).
fn parse_fib_trie(t: &str) -> Vec<Ipv4Addr> {
    let mut out = vec![];
    let mut last: Option<Ipv4Addr> = None;
    for l in t.lines() {
        let l = l.trim();
        if let Some(r) = l.strip_prefix("|-- ") {
            last = r.trim().parse().ok();
        } else if l.contains("/32 host LOCAL") {
            if let Some(a) = last {
                if !out.contains(&a) {
                    out.push(a);
                }
            }
        }
    }
    out
}

/// Alle eigenen privaten, nicht-Loopback-IPv4-Adressen, die Hauptadresse zuerst.
pub fn local_ips() -> Vec<Ipv4Addr> {
    let mut v: Vec<Ipv4Addr> = primary_ip().into_iter().collect();
    if let Ok(t) = std::fs::read_to_string("/proc/net/fib_trie") {
        for a in parse_fib_trie(&t) {
            if !v.contains(&a) {
                v.push(a);
            }
        }
    }
    v.retain(|a| !a.is_loopback() && (a.is_private() || a.is_link_local()));
    v
}

pub fn hostname() -> Option<String> {
    let h = std::fs::read_to_string("/proc/sys/kernel/hostname")
        .ok()
        .or_else(|| std::env::var("COMPUTERNAME").ok())
        .or_else(|| std::env::var("HOSTNAME").ok())?;
    let h = h.trim().to_lowercase();
    (!h.is_empty()
        && h.len() < 64
        && h.chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '.'))
    .then_some(h)
}

/// Namen, die das Zertifikat abdeckt (und damit auch die erlaubten Host-Header).
pub fn local_names() -> Vec<String> {
    let mut v: Vec<String> = local_ips().iter().map(|a| a.to_string()).collect();
    if let Some(h) = hostname() {
        if !h.contains('.') {
            v.push(format!("{h}.local")); // mDNS-Name nur für einfache Rechnernamen
        }
        v.push(h);
    }
    v.push("localhost".into());
    v.push("127.0.0.1".into());
    v
}

/// Host-Header für das Netzwerk-Interface: IP-Adresse aus privatem Netz oder der eigene Rechnername (Schutz gegen DNS-Rebinding:
/// ein fremder Domainname, der auf eine private Adresse zeigt, hat einen anderen Host-Header und wird abgewiesen).
pub fn host_ok(host: &str, port: u16) -> bool {
    let Some((h, p)) = host.rsplit_once(':') else {
        return false;
    };
    if p != port.to_string() {
        return false;
    }
    if let Ok(ip) = h.parse::<Ipv4Addr>() {
        return is_private(IpAddr::V4(ip));
    }
    let h = h.to_lowercase();
    h == "localhost" || hostname().is_some_and(|n| h == n || h == format!("{n}.local"))
}

// ---------- Vorschaltung: HTTPS durchreichen, einfaches HTTP auf https:// umleiten ----------
// Wer "192.168.x.x:47832" ohne https:// eintippt, bekäme sonst nur eine leere Antwort. Die Vorschaltung erkennt am ersten Byte,
// ob es TLS ist (0x16), und leitet sonst um. TLS-Verbindungen gehen an den internen HTTPS-Server auf 127.0.0.1;
// die echte Client-Adresse merkt sich die Vorschaltung unter dem lokalen Port der weitergeleiteten Verbindung.

pub type Peers = Arc<Mutex<HashMap<u16, SocketAddr>>>;
/// Letzte Verbindungsversuche (Unix-Zeit, Adresse, Art): zeigt am Gerät, ob ein anderes Gerät überhaupt ankommt.
pub type Seen = Arc<Mutex<VecDeque<(u64, String, &'static str)>>>;

fn note(seen: &Seen, ip: IpAddr, what: &'static str) {
    let t = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_secs());
    if let Ok(mut q) = seen.lock() {
        q.push_back((t, ip.to_string(), what));
        while q.len() > 8 {
            q.pop_front();
        }
    }
}
static CONNS: AtomicUsize = AtomicUsize::new(0);
const MAX_CONNS: usize = 256;
const IDLE: Duration = Duration::from_secs(120);

/// Antwort auf eine einfache HTTP-Anfrage: Umleitung auf https:// (nur für erlaubte Host-Header, immer auf "/").
pub fn plain_reply(request: &[u8], port: u16) -> Vec<u8> {
    let head = String::from_utf8_lossy(request);
    let host = head.lines().find_map(|l| {
        l.split_once(':')
            .filter(|(k, _)| k.eq_ignore_ascii_case("host"))
            .map(|(_, v)| v.trim().to_string())
    });
    match host {
        Some(h) if host_ok(&h, port) => {
            format!("HTTP/1.1 301 Moved Permanently\r\nLocation: https://{h}/\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").into_bytes()
        }
        _ => b"HTTP/1.1 400 Bad Request\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: 29\r\nConnection: close\r\n\r\nBitte https:// verwenden.\r\n\r\n".to_vec(),
    }
}

fn redirect(mut c: TcpStream, port: u16) {
    let _ = c.set_read_timeout(Some(Duration::from_secs(5)));
    let mut buf = [0u8; 4096];
    let mut n = 0;
    while n < buf.len() {
        match c.read(&mut buf[n..]) {
            Ok(0) | Err(_) => break,
            Ok(k) => {
                n += k;
                if buf[..n].windows(4).any(|w| w == b"\r\n\r\n") {
                    break;
                }
            }
        }
    }
    let _ = c.write_all(&plain_reply(&buf[..n], port));
    let _ = c.shutdown(Shutdown::Both);
}

fn tunnel(c: TcpStream, client: SocketAddr, inner: u16, peers: &Peers) {
    let Ok(up) = TcpStream::connect(("127.0.0.1", inner)) else {
        return;
    };
    let Ok(lp) = up.local_addr().map(|a| a.port()) else {
        return;
    };
    if let Ok(mut m) = peers.lock() {
        m.insert(lp, client);
    }
    let _ = c.set_read_timeout(Some(IDLE));
    let _ = up.set_read_timeout(Some(IDLE));
    if let (Ok(mut c2), Ok(mut up2)) = (c.try_clone(), up.try_clone()) {
        let t = std::thread::spawn(move || {
            let _ = io::copy(&mut c2, &mut up2);
            let _ = up2.shutdown(Shutdown::Both);
        });
        let _ = io::copy(&mut &up, &mut &c);
        let _ = c.shutdown(Shutdown::Both);
        let _ = up.shutdown(Shutdown::Both);
        let _ = t.join();
    }
    if let Ok(mut m) = peers.lock() {
        if m.get(&lp) == Some(&client) {
            m.remove(&lp);
        }
    }
}

/// Nimmt Verbindungen auf dem öffentlichen Port an (blockiert, bis `stop` gesetzt und eine Verbindung eingegangen ist).
pub fn run_front(
    l: TcpListener,
    inner: u16,
    port: u16,
    peers: Peers,
    seen: Seen,
    stop: Arc<AtomicBool>,
) {
    for c in l.incoming() {
        if stop.load(Ordering::Relaxed) {
            break;
        }
        let Ok(c) = c else { continue };
        let Ok(client) = c.peer_addr() else { continue };
        if !is_private(client.ip()) {
            note(&seen, client.ip(), "abgewiesen (kein privates Netz)");
            continue;
        }
        if CONNS.load(Ordering::Relaxed) >= MAX_CONNS {
            continue; // zu viele offene Verbindungen: sofort schließen
        }
        CONNS.fetch_add(1, Ordering::Relaxed);
        let (peers, seen) = (peers.clone(), seen.clone());
        std::thread::spawn(move || {
            let _ = c.set_read_timeout(Some(Duration::from_secs(10)));
            let mut first = [0u8; 1];
            match c.peek(&mut first) {
                Ok(1) if first[0] == 0x16 => {
                    note(&seen, client.ip(), "https");
                    tunnel(c, client, inner, &peers)
                }
                Ok(1) => {
                    note(&seen, client.ip(), "http, auf https umgeleitet");
                    redirect(c, port)
                }
                _ => note(&seen, client.ip(), "verbunden, aber keine Daten gesendet"),
            }
            CONNS.fetch_sub(1, Ordering::Relaxed);
        });
    }
}

#[derive(Serialize, Deserialize, Clone)]
pub struct Cert {
    pub cert_pem: String,
    pub key_pem: String,
    pub names: Vec<String>,
    pub created: u64,
    pub fp: String,
}

const VALID_DAYS: i64 = 800; // Apple akzeptiert höchstens 825 Tage
pub const RENEW_AFTER: u64 = 700 * 86_400;

/// Selbstsigniertes Zertifikat für die angegebenen Namen. fp = SHA-256 des Zertifikats (zum Vergleichen beim ersten Verbinden).
pub fn make_cert(names: &[String], now: u64) -> Result<Cert, String> {
    let mut p = rcgen::CertificateParams::new(names.to_vec());
    let mut dn = rcgen::DistinguishedName::new();
    dn.push(rcgen::DnType::CommonName, "USB Vault");
    p.distinguished_name = dn;
    let t = time::OffsetDateTime::now_utc();
    p.not_before = t - time::Duration::days(1);
    p.not_after = t + time::Duration::days(VALID_DAYS);
    p.extended_key_usages = vec![rcgen::ExtendedKeyUsagePurpose::ServerAuth];
    let c = rcgen::Certificate::from_params(p).map_err(|e| e.to_string())?;
    let der = c.serialize_der().map_err(|e| e.to_string())?;
    Ok(Cert {
        cert_pem: c.serialize_pem().map_err(|e| e.to_string())?,
        key_pem: c.serialize_private_key_pem(),
        names: names.to_vec(),
        created: now,
        fp: fingerprint(&der),
    })
}

pub fn fingerprint(der: &[u8]) -> String {
    Sha256::digest(der)
        .iter()
        .map(|b| format!("{b:02X}"))
        .collect::<Vec<_>>()
        .join(":")
}

/// Passt ein gespeichertes Zertifikat noch (alle aktuellen Namen enthalten, nicht zu alt)?
pub fn cert_usable(c: &Cert, names: &[String], now: u64) -> bool {
    names.iter().all(|n| c.names.contains(n)) && now.saturating_sub(c.created) < RENEW_AFTER
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn private_ranges() {
        for ok in [
            "10.0.0.5",
            "192.168.1.20",
            "172.16.3.4",
            "169.254.1.1",
            "127.0.0.1",
            "fd00::1",
            "fe80::1",
        ] {
            assert!(is_private(ok.parse().unwrap()), "{ok}");
        }
        for bad in [
            "8.8.8.8",
            "172.32.0.1",
            "100.64.0.1",
            "2001:db8::1",
            "192.169.0.1",
        ] {
            assert!(!is_private(bad.parse().unwrap()), "{bad}");
        }
    }

    #[test]
    fn host_header_rules() {
        assert!(host_ok("192.168.1.20:47832", 47832));
        assert!(host_ok("localhost:47832", 47832));
        assert!(!host_ok("192.168.1.20:47831", 47832), "falscher Port");
        assert!(!host_ok("8.8.8.8:47832", 47832), "öffentliche IP");
        assert!(
            !host_ok("evil.example.com:47832", 47832),
            "fremder Name (DNS-Rebinding)"
        );
        assert!(!host_ok("192.168.1.20", 47832), "ohne Port");
    }

    #[test]
    fn plain_http_is_redirected_to_https() {
        let r = String::from_utf8(plain_reply(
            b"GET /evil?x=1 HTTP/1.1\r\nHost: 192.168.1.20:47832\r\n\r\n",
            47832,
        ))
        .unwrap();
        assert!(
            r.starts_with("HTTP/1.1 301")
                && r.contains("Location: https://192.168.1.20:47832/\r\n"),
            "{r}"
        );
        for bad in [
            &b"GET / HTTP/1.1\r\nHost: evil.example.com:47832\r\n\r\n"[..],
            b"GET / HTTP/1.1\r\n\r\n",
            b"\x00\x01",
        ] {
            assert!(
                String::from_utf8_lossy(&plain_reply(bad, 47832)).starts_with("HTTP/1.1 400"),
                "fremder Host: keine Umleitung"
            );
        }
    }

    #[test]
    fn fib_trie_parse() {
        let t = "Main:\n  +-- 0.0.0.0/0 3 0 5\n     |-- 0.0.0.0\n        /0 universe UNICAST\n     +-- 192.168.1.0/24 2 0 2\n        |-- 192.168.1.0\n           /32 link BROADCAST\n        |-- 192.168.1.23\n           /32 host LOCAL\n        |-- 192.168.1.255\n           /32 link BROADCAST\n     +-- 127.0.0.0/8 2 0 2\n        |-- 127.0.0.1\n           /32 host LOCAL\n";
        assert_eq!(
            parse_fib_trie(t),
            vec![
                "192.168.1.23".parse::<Ipv4Addr>().unwrap(),
                "127.0.0.1".parse().unwrap()
            ]
        );
    }

    #[test]
    fn cert_has_names_and_fingerprint() {
        let n = vec![
            "192.168.1.23".to_string(),
            "mein-pc".to_string(),
            "localhost".to_string(),
        ];
        let c = make_cert(&n, 1_000).unwrap();
        assert!(c.cert_pem.contains("BEGIN CERTIFICATE") && c.key_pem.contains("PRIVATE KEY"));
        assert_eq!(c.fp.split(':').count(), 32);
        assert!(cert_usable(&c, &n, 1_000 + 86_400));
        assert!(
            !cert_usable(&c, &["10.0.0.9".to_string()], 1_000),
            "neue IP: neues Zertifikat"
        );
        assert!(!cert_usable(&c, &n, 1_000 + RENEW_AFTER), "zu alt");
    }
}
