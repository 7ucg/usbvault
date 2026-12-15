// Gehört das Gegenüber einer Loopback-Verbindung demselben Benutzer? Ein Port auf 127.0.0.1 ist für ALLE Benutzer des Rechners
// erreichbar; hier wird (nur Linux, über /proc/net/tcp und tcp6) der Besitzer des Client-Sockets bzw. des Listeners ermittelt.
// Sicherheitsstandard ist "ablehnen": steht der Besitzer nicht positiv fest, gilt das Gegenüber als fremd (Linux).
// shortcut: unter Windows/macOS gibt es keine Prüfung (alles gilt als vertrauenswürdig); bei Bedarf GetExtendedTcpTable nutzen.
#[cfg(target_os = "linux")]
mod imp {
    use std::{fs, os::unix::fs::MetadataExt};

    fn rows() -> Option<Vec<Vec<String>>> {
        let mut out = vec![];
        let mut any = false;
        for f in ["/proc/net/tcp", "/proc/net/tcp6"] {
            if let Ok(t) = fs::read_to_string(f) {
                any = true;
                out.extend(
                    t.lines()
                        .skip(1)
                        .map(|l| l.split_whitespace().map(String::from).collect::<Vec<_>>())
                        .filter(|r| r.len() > 7),
                );
            }
        }
        any.then_some(out) // Spalten: sl local rem st queues tr retrnsmt uid ...
    }
    fn port(field: &str) -> Option<u16> {
        u16::from_str_radix(field.split(':').nth(1)?, 16).ok()
    }
    /// 127.0.0.1 (IPv4 "0100007F", auch als v4-mapped in tcp6 "...0000FFFF0100007F")
    fn loopback(field: &str) -> bool {
        field
            .split(':')
            .next()
            .is_some_and(|a| a.ends_with("0100007F"))
    }

    pub fn my_uid() -> Option<u32> {
        fs::metadata("/proc/self").ok().map(|m| m.uid())
    }
    /// Lässt sich die Socket-Tabelle überhaupt lesen?
    pub fn table_readable() -> bool {
        rows().is_some()
    }
    /// UID des Prozesses, dem der Client-Socket (127.0.0.1:`client` → 127.0.0.1:`server`) gehört.
    pub fn client_uid(server: u16, client: u16) -> Option<u32> {
        rows()?.iter().find(|r| {
            loopback(&r[1])
                && loopback(&r[2])
                && port(&r[1]) == Some(client)
                && port(&r[2]) == Some(server)
        })?[7]
            .parse()
            .ok()
    }
    /// UID des Prozesses auf der SERVER-Seite einer Verbindung (127.0.0.1:`server` ← Client-Port `client`), also des Gegenübers.
    pub fn server_uid(server: u16, client: u16) -> Option<u32> {
        rows()?.iter().find(|r| {
            r[3] != "0A"
                && loopback(&r[1])
                && loopback(&r[2])
                && port(&r[1]) == Some(server)
                && port(&r[2]) == Some(client)
        })?[7]
            .parse()
            .ok()
    }
    /// UIDs aller Prozesse, die auf `p` lauschen (IPv4 und IPv6).
    pub fn listener_uids(p: u16) -> Vec<u32> {
        rows()
            .unwrap_or_default()
            .iter()
            .filter(|r| r[3] == "0A" && port(&r[1]) == Some(p))
            .filter_map(|r| r[7].parse().ok())
            .collect()
    }
}

#[cfg(not(target_os = "linux"))]
mod imp {
    pub fn my_uid() -> Option<u32> {
        None
    }
    pub fn table_readable() -> bool {
        false
    }
    pub fn client_uid(_: u16, _: u16) -> Option<u32> {
        None
    }
    pub fn listener_uids(_: u16) -> Vec<u32> {
        vec![]
    }
    pub fn server_uid(_: u16, _: u16) -> Option<u32> {
        None
    }
}

pub use imp::*;

/// true, wenn die Verbindung NICHT sicher von demselben Benutzer kommt (Linux). Ist die Socket-Tabelle gar nicht lesbar
/// (Container o. Ä.), lässt sich nichts prüfen; das ist eine Eigenschaft der Umgebung, nicht des Angreifers.
pub fn is_other_user(server: u16, client: u16) -> bool {
    let Some(me) = my_uid() else { return false };
    match client_uid(server, client) {
        Some(c) => c != me,
        None => table_readable(),
    }
}

/// Wartet (bis `timeout`), bis feststeht, dass das Gegenüber dieser Verbindung ein Prozess des eigenen Benutzers ist.
/// Vor dem accept() des Servers meldet Linux den Besitzer 0, daher wird kurz gewartet. Ein fremder Benutzer wird sofort,
/// Unklarheit nach dem Timeout abgelehnt (fail closed). Ohne Prüfmöglichkeit (andere Systeme) wird nicht geprüft (true).
pub fn peer_is_me(server: u16, client: u16, timeout: std::time::Duration) -> bool {
    let Some(me) = my_uid() else { return true };
    let end = std::time::Instant::now() + timeout;
    loop {
        match server_uid(server, client) {
            Some(u) if u == me => return true,
            Some(u) if u != 0 => return false, // eindeutig ein anderer Benutzer
            _ => {} // noch nicht angenommen (0) oder nicht auffindbar: weiter warten
        }
        if std::time::Instant::now() >= end {
            return false;
        }
        std::thread::sleep(std::time::Duration::from_millis(10));
    }
}

/// true, wenn auf `p` ausschließlich Prozesse desselben Benutzers lauschen. Unbekannt oder niemand = nicht vertrauenswürdig.
pub fn listener_trusted(p: u16) -> bool {
    match my_uid() {
        Some(me) => {
            let u = listener_uids(p);
            !u.is_empty() && u.iter().all(|x| *x == me)
        }
        None => true, // keine Prüfung möglich (siehe shortcut oben)
    }
}

#[cfg(all(test, target_os = "linux"))]
mod tests {
    use super::*;
    use std::net::{TcpListener, TcpStream};

    #[test]
    fn own_loopback_connection_belongs_to_me() {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let sp = l.local_addr().unwrap().port();
        let c = TcpStream::connect(("127.0.0.1", sp)).unwrap();
        let cp = c.local_addr().unwrap().port();
        let _srv = l.accept().unwrap();
        assert!(my_uid().is_some() && table_readable());
        assert_eq!(client_uid(sp, cp), my_uid());
        assert_eq!(server_uid(sp, cp), my_uid());
        let ms = std::time::Duration::from_millis(150);
        assert!(
            peer_is_me(sp, cp, ms) && !peer_is_me(sp, 1, ms),
            "unbekannte Verbindung wird nicht vertraut"
        );
        assert_eq!(listener_uids(sp), vec![my_uid().unwrap()]);
        assert!(!is_other_user(sp, cp) && listener_trusted(sp));
    }

    #[test]
    fn unknown_peer_is_refused() {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let sp = l.local_addr().unwrap().port();
        assert!(
            is_other_user(sp, 1),
            "Verbindung nicht auffindbar → fremd (fail closed)"
        );
        assert!(
            !listener_trusted(1),
            "niemand lauscht → nicht vertrauenswürdig"
        );
    }
}
