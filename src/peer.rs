// Gehört das Gegenüber einer Loopback-Verbindung demselben Benutzer? Ein Port auf 127.0.0.1 ist für ALLE Benutzer des Rechners
// erreichbar; hier wird (nur Linux, über /proc/net/tcp) der Besitzer des Client-Sockets bzw. des Listeners ermittelt.
// shortcut: unter Windows/macOS gibt es keine Prüfung (liefert None = unbekannt); bei Bedarf GetExtendedTcpTable nutzen.
#[cfg(target_os = "linux")]
mod imp {
    use std::{fs, os::unix::fs::MetadataExt};

    fn port(field: &str) -> Option<u16> {
        u16::from_str_radix(field.split(':').nth(1)?, 16).ok()
    }

    fn find(want: impl Fn(&[&str]) -> bool) -> Option<u32> {
        let t = fs::read_to_string("/proc/net/tcp").ok()?;
        // Spalten: sl local rem st queues tr retrnsmt uid ...
        t.lines()
            .skip(1)
            .map(|l| l.split_whitespace().collect::<Vec<_>>())
            .find(|r| r.len() > 7 && want(r))?[7]
            .parse()
            .ok()
    }

    pub fn my_uid() -> Option<u32> {
        fs::metadata("/proc/self").ok().map(|m| m.uid())
    }
    /// UID des Prozesses, dem der Client-Socket (lokaler Port `client` → `server`) gehört.
    pub fn client_uid(server: u16, client: u16) -> Option<u32> {
        find(|r| port(r[1]) == Some(client) && port(r[2]) == Some(server))
    }
    /// UID des Prozesses, der auf `p` lauscht.
    pub fn listener_uid(p: u16) -> Option<u32> {
        find(|r| r[3] == "0A" && port(r[1]) == Some(p))
    }
}

#[cfg(not(target_os = "linux"))]
mod imp {
    pub fn my_uid() -> Option<u32> {
        None
    }
    pub fn client_uid(_: u16, _: u16) -> Option<u32> {
        None
    }
    pub fn listener_uid(_: u16) -> Option<u32> {
        None
    }
}

pub use imp::*;

/// true, wenn die Verbindung von einem ANDEREN Benutzer kommt (unbekannt gilt als gleich).
pub fn is_other_user(server: u16, client: u16) -> bool {
    matches!((client_uid(server, client), my_uid()), (Some(c), Some(me)) if c != me)
}

/// true, wenn auf `p` ein Prozess eines anderen Benutzers lauscht.
pub fn listener_is_other_user(p: u16) -> bool {
    matches!((listener_uid(p), my_uid()), (Some(l), Some(me)) if l != me)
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
        assert!(my_uid().is_some());
        assert_eq!(client_uid(sp, cp), my_uid());
        assert_eq!(listener_uid(sp), my_uid());
        assert!(!is_other_user(sp, cp) && !listener_is_other_user(sp));
        assert_eq!(client_uid(sp, 1), None, "unbekannte Verbindung");
    }
}
