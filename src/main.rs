// usbvault: portabler, verschlüsselter Tresor (Passwörter, Texte, Bilder, beliebige Dateien/ZIPs).
// Läuft als lokaler Webserver auf 127.0.0.1, Daten liegen verschlüsselt in ./vault neben dem Programm.
use argon2::Argon2;
use chacha20poly1305::{
    ChaCha20Poly1305, KeyInit,
    aead::{Aead, Payload},
};
use serde::{Deserialize, Serialize};
use std::{fs, io::Cursor, path::PathBuf, process::Command};
use tiny_http::{Header, Method, Request, Response, Server};

type Resp = Response<Cursor<Vec<u8>>>;

#[derive(Serialize, Deserialize, Clone, Default)]
struct Item {
    #[serde(default)]
    id: String,
    kind: String, // "password" | "text" | "file"
    name: String,
    #[serde(default)]
    user: String,
    #[serde(default)]
    secret: String,
    #[serde(default)]
    url: String,
    #[serde(default)]
    note: String,
    #[serde(default)]
    size: u64,
    #[serde(default)]
    ts: u64,
}

struct St {
    dir: PathBuf,
    key: Option<[u8; 32]>,
    token: String,
    items: Vec<Item>,
    port: u16,
}

fn rand_hex(n: usize) -> String {
    let mut b = vec![0u8; n];
    getrandom::fill(&mut b).expect("kein Zufall verfügbar");
    hex::encode(b)
}

fn seal(key: &[u8; 32], aad: &str, data: &[u8]) -> Vec<u8> {
    let mut nonce = [0u8; 12];
    getrandom::fill(&mut nonce).expect("kein Zufall verfügbar");
    let c = ChaCha20Poly1305::new_from_slice(key).unwrap();
    let mut out = nonce.to_vec();
    out.extend(
        c.encrypt(
            &nonce.into(),
            Payload {
                msg: data,
                aad: aad.as_bytes(),
            },
        )
        .unwrap(),
    );
    out
}

fn open(key: &[u8; 32], aad: &str, data: &[u8]) -> Option<Vec<u8>> {
    if data.len() < 12 + 16 {
        return None;
    }
    let (n, ct) = data.split_at(12);
    let nonce: [u8; 12] = n.try_into().ok()?;
    let c = ChaCha20Poly1305::new_from_slice(key).ok()?;
    c.decrypt(
        &nonce.into(),
        Payload {
            msg: ct,
            aad: aad.as_bytes(),
        },
    )
    .ok()
}

fn derive(pw: &[u8], salt: &[u8]) -> [u8; 32] {
    let mut k = [0u8; 32];
    // shortcut: Argon2-Defaults (19 MiB, t=2), bei Bedarf auf 64+ MiB erhöhen
    Argon2::default()
        .hash_password_into(pw, salt, &mut k)
        .expect("argon2");
    k
}

fn atomic_write(p: &PathBuf, data: &[u8]) -> std::io::Result<()> {
    let tmp = p.with_extension("tmp");
    fs::write(&tmp, data)?;
    fs::rename(&tmp, p)
}

impl St {
    fn save_index(&self) {
        let key = self.key.as_ref().expect("gesperrt");
        let json = serde_json::to_vec(&self.items).unwrap();
        atomic_write(&self.dir.join("index.enc"), &seal(key, "index", &json))
            .expect("index schreiben");
    }

    /// Legt den Tresor an (falls neu) oder entsperrt ihn. false = falsches Passwort.
    fn unlock(&mut self, pw: &str) -> bool {
        let salt_p = self.dir.join("salt");
        let idx_p = self.dir.join("index.enc");
        fs::create_dir_all(&self.dir).expect("vault-Ordner");
        if !idx_p.exists() {
            if pw.is_empty() {
                return false;
            }
            let mut salt = [0u8; 16];
            getrandom::fill(&mut salt).unwrap();
            fs::write(&salt_p, salt).unwrap();
            self.key = Some(derive(pw.as_bytes(), &salt));
            self.items.clear();
            self.save_index();
            return true;
        }
        let Ok(salt) = fs::read(&salt_p) else {
            return false;
        };
        let key = derive(pw.as_bytes(), &salt);
        let Some(plain) = open(&key, "index", &fs::read(&idx_p).unwrap_or_default()) else {
            std::thread::sleep(std::time::Duration::from_millis(800));
            return false;
        };
        let Ok(items) = serde_json::from_slice(&plain) else {
            return false;
        };
        self.items = items;
        self.key = Some(key);
        true
    }
}

fn reply(code: u16, ctype: &str, body: Vec<u8>) -> Resp {
    let mut r = Response::from_data(body).with_status_code(code);
    for (k, v) in [
        ("Content-Type", ctype),
        ("Cache-Control", "no-store"),
        ("X-Content-Type-Options", "nosniff"),
        (
            "Content-Security-Policy",
            if ctype.starts_with("text/html") {
                "default-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'"
            } else {
                "sandbox; default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'"
            },
        ),
    ] {
        r.add_header(Header::from_bytes(k, v).unwrap());
    }
    r
}

fn json<T: Serialize>(v: &T) -> Resp {
    reply(200, "application/json", serde_json::to_vec(v).unwrap())
}

fn mime(name: &str) -> &'static str {
    match name
        .rsplit('.')
        .next()
        .unwrap_or("")
        .to_lowercase()
        .as_str()
    {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "svg" => "image/svg+xml",
        "mp3" => "audio/mpeg",
        "ogg" => "audio/ogg",
        "wav" => "audio/wav",
        "mp4" => "video/mp4",
        "webm" => "video/webm",
        _ => "application/octet-stream", // Text/HTML werden nie als HTML ausgeliefert
    }
}

fn cookie_token(rq: &Request, port: u16) -> Option<String> {
    let h = rq.headers().iter().find(|h| h.field.equiv("Cookie"))?;
    let pre = format!("t{port}=");
    h.value
        .as_str()
        .split(';')
        .find_map(|p| p.trim().strip_prefix(pre.as_str()).map(String::from))
}

const MAX_SMALL: usize = 64 * 1024; // Passwort/JSON
const MAX_BLOB: usize = 1 << 30; // shortcut: 1 GiB pro Datei, da komplett im RAM; bei Bedarf Streaming einbauen

fn body(rq: &mut Request) -> Vec<u8> {
    let mut b = Vec::new();
    let _ = rq.as_reader().read_to_end(&mut b); // shortcut: ganze Datei im RAM, ok bis ein paar 100 MB
    b
}

fn handle(st: &mut St, rq: &mut Request) -> Resp {
    // Schutz gegen DNS-Rebinding: nur echte Loopback-Hosts
    let host = rq
        .headers()
        .iter()
        .find(|h| h.field.equiv("Host"))
        .map(|h| h.value.as_str().to_string())
        .unwrap_or_default();
    if host != format!("127.0.0.1:{}", st.port) && host != format!("localhost:{}", st.port) {
        return reply(403, "text/plain", b"host".to_vec());
    }
    let method = rq.method().clone();
    let url = rq.url().split('?').next().unwrap_or("").to_string();
    let parts: Vec<&str> = url.trim_matches('/').split('/').collect();

    if method != Method::Get {
        // CSRF: Browser senden bei Schreibzugriffen immer Origin; nur unsere eigene Seite ist erlaubt
        let origin = rq
            .headers()
            .iter()
            .find(|h| h.field.equiv("Origin"))
            .map(|h| h.value.as_str().to_string())
            .unwrap_or_default();
        if origin != format!("http://{host}") {
            return reply(403, "text/plain", b"origin".to_vec());
        }
        // Größenlimit schon vor dem Lesen (auch vor dem Login); chunked wird abgelehnt, fehlende Länge = kein Body
        let max = if method == Method::Put && parts.len() == 3 && parts[1] == "blob" {
            MAX_BLOB
        } else {
            MAX_SMALL
        };
        let chunked = rq
            .headers()
            .iter()
            .any(|h| h.field.equiv("Transfer-Encoding"));
        if chunked || rq.body_length().is_some_and(|n| n > max) {
            return reply(413, "text/plain", b"zu gross".to_vec());
        }
    }

    match (&method, parts.as_slice()) {
        (Method::Get, [""]) => {
            return reply(
                200,
                "text/html; charset=utf-8",
                include_bytes!("../ui/dist/index.html").to_vec(),
            );
        }
        (Method::Get, ["api", "state"]) => {
            let unlocked =
                st.key.is_some() && cookie_token(rq, st.port).as_deref() == Some(st.token.as_str());
            return json(
                &serde_json::json!({ "exists": st.dir.join("index.enc").exists(), "unlocked": unlocked }),
            );
        }
        (Method::Post, ["api", "unlock"]) => {
            let pw = String::from_utf8_lossy(&body(rq)).to_string();
            if !st.unlock(&pw) {
                return reply(403, "text/plain", b"falsches Passwort".to_vec());
            }
            st.token = rand_hex(16);
            let mut r = reply(200, "text/plain", b"ok".to_vec());
            r.add_header(
                Header::from_bytes(
                    "Set-Cookie",
                    format!(
                        "t{}={}; HttpOnly; SameSite=Strict; Path=/",
                        st.port, st.token
                    ),
                )
                .unwrap(),
            );
            return r;
        }
        _ => {}
    }

    // alles Weitere nur mit gültigem Token
    let Some(key) = st.key else {
        return reply(401, "text/plain", b"gesperrt".to_vec());
    };
    if cookie_token(rq, st.port).as_deref() != Some(st.token.as_str()) {
        return reply(401, "text/plain", b"gesperrt".to_vec());
    }

    match (&method, parts.as_slice()) {
        (Method::Post, ["api", "lock"]) => {
            st.key = None;
            st.items.clear();
            st.token.clear();
            reply(200, "text/plain", b"ok".to_vec())
        }
        (Method::Get, ["api", "items"]) => json(&st.items),
        (Method::Post, ["api", "item"]) => {
            let Ok(mut it) = serde_json::from_slice::<Item>(&body(rq)) else {
                return reply(400, "text/plain", b"json".to_vec());
            };
            if !["password", "text", "file"].contains(&it.kind.as_str()) {
                return reply(400, "text/plain", b"kind".to_vec());
            }
            it.id = rand_hex(8);
            it.size = 0;
            it.ts = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_secs())
                .unwrap_or(0);
            st.items.push(it.clone());
            st.save_index();
            json(&it)
        }
        (Method::Put, ["api", "item", id]) => {
            let Ok(n) = serde_json::from_slice::<Item>(&body(rq)) else {
                return reply(400, "text/plain", b"json".to_vec());
            };
            let Some(it) = st.items.iter_mut().find(|i| i.id == *id) else {
                return reply(404, "text/plain", b"nf".to_vec());
            };
            (it.name, it.user, it.secret, it.url, it.note) =
                (n.name, n.user, n.secret, n.url, n.note);
            let out = it.clone();
            st.save_index();
            json(&out)
        }
        (Method::Delete, ["api", "item", id]) => {
            let Some(pos) = st.items.iter().position(|i| i.id == *id) else {
                return reply(404, "text/plain", b"nf".to_vec());
            };
            let it = st.items.remove(pos);
            let _ = fs::remove_file(st.dir.join(format!("{}.bin", it.id)));
            st.save_index();
            reply(200, "text/plain", b"ok".to_vec())
        }
        (Method::Get, ["api", "blob", id]) => {
            // id kommt nur aus dem Index → kein Path-Traversal möglich
            let Some(it) = st.items.iter().find(|i| i.id == *id) else {
                return reply(404, "text/plain", b"nf".to_vec());
            };
            let data = match fs::read(st.dir.join(format!("{}.bin", it.id))) {
                Ok(raw) => match open(&key, &it.id, &raw) {
                    Some(d) => d,
                    None => return reply(500, "text/plain", b"korrupt".to_vec()),
                },
                Err(_) => Vec::new(), // neues, noch leeres Item
            };
            reply(200, mime(&it.name), data)
        }
        (Method::Put, ["api", "blob", id]) => {
            let data = body(rq);
            let Some(it) = st.items.iter_mut().find(|i| i.id == *id) else {
                return reply(404, "text/plain", b"nf".to_vec());
            };
            it.size = data.len() as u64;
            let p = st.dir.join(format!("{}.bin", it.id));
            atomic_write(&p, &seal(&key, &it.id, &data)).expect("blob schreiben");
            st.save_index();
            reply(200, "text/plain", b"ok".to_vec())
        }
        _ => reply(404, "text/plain", b"nf".to_vec()),
    }
}

fn main() {
    let dir = std::env::var("USBVAULT_DIR")
        .map(PathBuf::from)
        .unwrap_or_else(|_| {
            std::env::current_exe()
                .ok()
                .and_then(|p| p.parent().map(|d| d.join("vault")))
                .unwrap_or_else(|| "vault".into())
        });
    let server = Server::http("127.0.0.1:0").expect("kein Port");
    let port = server.server_addr().to_ip().unwrap().port();
    let url = format!("http://127.0.0.1:{port}/");
    println!(
        "usbvault läuft: {url}\nTresor: {}\nBeenden: Strg+C",
        dir.display()
    );
    let _ = if cfg!(windows) {
        Command::new("cmd").args(["/c", "start", "", &url]).spawn()
    } else if cfg!(target_os = "macos") {
        Command::new("open").arg(&url).spawn()
    } else {
        Command::new("xdg-open").arg(&url).spawn()
    };
    let mut st = St {
        dir,
        key: None,
        token: String::new(),
        items: vec![],
        port,
    };
    for mut rq in server.incoming_requests() {
        let r = handle(&mut st, &mut rq);
        let _ = rq.respond(r);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn seal_roundtrip_and_tamper() {
        let k = derive(b"pw", b"0123456789abcdef");
        let ct = seal(&k, "a", b"geheim");
        assert_eq!(open(&k, "a", &ct).unwrap(), b"geheim");
        assert!(open(&k, "b", &ct).is_none(), "falsche AAD");
        assert!(
            open(&derive(b"x", b"0123456789abcdef"), "a", &ct).is_none(),
            "falscher Key"
        );
        let mut bad = ct.clone();
        *bad.last_mut().unwrap() ^= 1;
        assert!(open(&k, "a", &bad).is_none(), "manipuliert");
    }

    #[test]
    fn unlock_create_then_reopen() {
        let dir = std::env::temp_dir().join(format!("uv-test-{}", rand_hex(4)));
        let mk = || St {
            dir: dir.clone(),
            key: None,
            token: String::new(),
            items: vec![],
            port: 0,
        };
        let mut a = mk();
        assert!(a.unlock("master"));
        a.items.push(Item {
            id: "1".into(),
            kind: "text".into(),
            name: "n".into(),
            ..Default::default()
        });
        a.save_index();
        let mut b = mk();
        assert!(!b.unlock("falsch"));
        assert!(b.unlock("master"));
        assert_eq!(b.items.len(), 1);
        let _ = fs::remove_dir_all(dir);
    }
}
