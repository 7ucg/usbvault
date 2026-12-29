#![cfg_attr(all(windows, not(test)), windows_subsystem = "windows")]
// usbvault: portabler, verschlüsselter Tresor (Passwörter, Texte, Bilder, beliebige Dateien/ZIPs).
// Läuft als lokaler Webserver auf 127.0.0.1, Daten liegen komprimiert + verschlüsselt in ./vault neben dem Programm.
//
// Kryptografie (alles symmetrisch, 256 Bit → quantenresistent; Grover lässt ≥128 Bit übrig, kein RSA/ECC):
//   Passwort --Argon2id--> KEK --entschlüsselt--> Vault-Key (zufällig, 32 Byte) --XChaCha20-Poly1305--> Index + Blobs
//   Recovery-Key (zufällig, 32 Byte) entschlüsselt denselben Vault-Key → Passwort ändern/vergessen ohne Datenverlust.
mod bw;
mod drive;
mod net;
mod peer;
mod setup;

use argon2::{Algorithm, Argon2, Params, Version};
use chacha20poly1305::{
    KeyInit, XChaCha20Poly1305,
    aead::{Aead, Payload},
};
use flate2::{Compression, read::DeflateDecoder, write::DeflateEncoder};
use serde::{Deserialize, Serialize};
use std::sync::{
    Arc,
    atomic::{AtomicUsize, Ordering},
    mpsc,
};
use std::{
    fs,
    io::{Cursor, Read, Write},
    path::PathBuf,
    process::Command,
};
use tiny_http::{
    ConfigListenAddr, Header, Method, Request, Response, Server, ServerConfig, SslConfig,
};

type Resp = Response<Cursor<Vec<u8>>>;
type Key = [u8; 32];

// Argon2id: 128 MiB, 3 Durchläufe, 2 Lanes (Tests: winzig, sonst zu langsam im Debug-Build)
const KDF: (u32, u32, u32) = if cfg!(test) {
    (8, 1, 1)
} else {
    (131_072, 3, 2)
};
/// Eintragstypen: Login, Notiz, Datei, Passkey, VPN-Konfiguration, Authenticator (nur 2FA), Anwendung/Lizenz, Bitwarden-Zugang (nur API-Schlüssel/E-Mail/SSO-Kennung, nie das Master-Passwort), Karte, WLAN
const KINDS: [&str; 10] = [
    "password",
    "text",
    "file",
    "passkey",
    "vpn",
    "totp",
    "app",
    "bitwarden",
    "card",
    "wifi",
];
/// Typen, deren Inhalt als verschlüsselter Blob liegt (Datei-Upload läuft separat)
fn blob_kind(k: &str) -> bool {
    k == "text" || k == "vpn"
}
const MAX_SMALL: usize = 64 * 1024; // Passwort/JSON
const MAX_BULK: usize = 32 << 20; // Massen-Import (JSON-Liste)
const MAX_BLOB: usize = 1 << 30; // shortcut: 1 GiB pro Datei, da komplett im RAM; bei Bedarf Streaming einbauen

#[derive(Serialize, Deserialize, Clone, Default)]
struct Item {
    #[serde(default)]
    id: String,
    kind: String, // siehe KINDS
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
    tags: String,
    #[serde(default)]
    totp: String, // Base32-Secret für 2FA-Codes
    #[serde(default)]
    fav: bool,
    /// Typabhängige Zusatzfelder (Passkey: rp_id, credential_id, user_handle, private_key, counter; Anwendung: vendor, version …)
    #[serde(default)]
    extra: std::collections::BTreeMap<String, String>,
    #[serde(default)]
    size: u64, // Originalgröße
    #[serde(default)]
    stored: u64, // Größe auf dem Stick (komprimiert + verschlüsselt)
    #[serde(default)]
    ts: u64,
    /// Zeitpunkt der letzten Änderung (Unix-Sekunden); 0 = unbekannt (Altbestand)
    #[serde(default)]
    mtime: u64,
    /// Zeitpunkt des Verschiebens in den Papierkorb; 0 = aktiv. Wird nur vom Server gesetzt.
    #[serde(default)]
    deleted: u64,
    /// Frühere Werte des Geheimnisses (neueste zuletzt, höchstens HISTORY_MAX). Wird nur vom Server gepflegt.
    #[serde(default)]
    history: Vec<Hist>,
}

#[derive(Serialize, Deserialize, Clone, Default)]
struct Hist {
    ts: u64,
    secret: String,
}

const HISTORY_MAX: usize = 10;
const TRASH_DAYS: u64 = 30;

/// Unverschlüsselter Header (enthält nur Verpackungen des Vault-Keys, keine Geheimnisse im Klartext).
#[derive(Serialize, Deserialize)]
struct Header2 {
    v: u32,
    m: u32,
    t: u32,
    p: u32,
    salt: String,
    wrap: String,     // Vault-Key unter KEK(Passwort)
    rec_wrap: String, // Vault-Key unter Recovery-Key
}

struct St {
    dir: PathBuf,
    key: Option<Key>,
    tokens: Vec<String>, // gültige Sitzungen (Gerät und Netzwerk getrennt, höchstens 8)
    items: Vec<Item>,
    port: u16,
    quit: bool,
    drive: drive::Drive,
    bw_child: Option<std::process::Child>, // selbst gestartetes `bw serve`
    bw_unlocked: Option<u16>, // Port eines von UNS entsperrten bw serve (wird wieder gesperrt)
    bw_tmp: Option<PathBuf>, // Arbeitsordner des mitgelieferten bw: nur für diese Sitzung, wird beim Beenden gelöscht
    bw_login: Option<std::process::Child>, // laufende SSO-Anmeldung (bw login --sso)
    bw_sso: Option<bool>,    // Ergebnis der letzten SSO-Anmeldung
    bw_pw: Option<bw::PwSession>, // laufende Anmeldung per E-Mail+Passwort (ein bw-Prozess, wartet ggf. auf einen Code)
    bw_pw_done: Option<(bool, String)>, // Ergebnis der letzten Passwort-Anmeldung
    bw_remember: bool, // Anmeldezustand von bw verschlüsselt im Tresor merken (Datei bw-state.enc)
    lan: Option<Lan>, // HTTPS-Zugang im lokalen Netzwerk (nur auf Wunsch, nur bei entsperrtem Tresor eingeschaltet)
    lan_tx: Option<mpsc::Sender<Job>>,
    fails: (u32, u64), // Fehlversuche und Sperre-bis am Gerät (Zähler, Sperre-bis)
    /// Netzwerk: Fehlversuche und Sperre-bis je Quell-IP (Zähler, Sperre-bis). So kann ein
    /// Angreifer im WLAN nicht den legitimen Netzwerk-Nutzer aussperren.
    lan_fails: std::collections::HashMap<String, (u32, u64)>,
    lan_alerts: u32, // Fehlversuche aus dem Netzwerk, bis der Nutzer am Gerät sie bestätigt
    lan_last_ip: Option<String>, // Adresse des letzten fehlgeschlagenen Netzwerk-Versuchs (Hinweis für den Nutzer am Gerät)
}

/// Laufender Netzwerk-Zugang.
struct Lan {
    server: Arc<Server>, // interner HTTPS-Server auf 127.0.0.1
    port: u16,           // öffentlicher Port (Vorschaltung)
    fp: String,
    peers: net::Peers,
    seen: net::Seen,
    stop: Arc<std::sync::atomic::AtomicBool>,
}

/// Eine Anfrage auf dem Weg zur Hauptschleife (lan = kam über das Netzwerk; body = schon gelesener kleiner Inhalt).
struct Job {
    rq: Request,
    lan: bool,
    body: Option<Vec<u8>>,
    _conn: Option<ConnGuard>, // hält die Verbindungszählung am Geräte-Port, bis die Antwort raus ist (wirkt nur per Drop)
}

/// Begrenzt gleichzeitige Verbindungen am Geräte-Port (dort gibt es sonst kein Limit → lokale
/// Ressourcen-Erschöpfung). Gibt das Limit beim Drop wieder frei.
struct ConnGuard(Arc<AtomicUsize>);
impl ConnGuard {
    fn acquire(c: &Arc<AtomicUsize>, max: usize) -> Option<Self> {
        if c.fetch_add(1, Ordering::Relaxed) >= max {
            c.fetch_sub(1, Ordering::Relaxed);
            return None;
        }
        Some(ConnGuard(c.clone()))
    }
}
impl Drop for ConnGuard {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::Relaxed);
    }
}
const DEVICE_MAX_CONNS: usize = 256;

thread_local! {
    static PREBODY: std::cell::RefCell<Option<Vec<u8>>> = const { std::cell::RefCell::new(None) };
}

fn rand_bytes<const N: usize>() -> [u8; N] {
    let mut b = [0u8; N];
    getrandom::fill(&mut b).expect("kein Zufall verfügbar");
    b
}
fn rand_hex(n: usize) -> String {
    let mut b = vec![0u8; n];
    getrandom::fill(&mut b).expect("kein Zufall verfügbar");
    hex::encode(b)
}

fn seal(key: &Key, aad: &str, data: &[u8]) -> Vec<u8> {
    let nonce = rand_bytes::<24>(); // 192-Bit-Nonce: zufällig sicher
    let c = XChaCha20Poly1305::new_from_slice(key).unwrap();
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

fn open(key: &Key, aad: &str, data: &[u8]) -> Option<Vec<u8>> {
    if data.len() < 24 + 16 {
        return None;
    }
    let (n, ct) = data.split_at(24);
    let nonce: [u8; 24] = n.try_into().ok()?;
    let c = XChaCha20Poly1305::new_from_slice(key).ok()?;
    c.decrypt(
        &nonce.into(),
        Payload {
            msg: ct,
            aad: aad.as_bytes(),
        },
    )
    .ok()
}

/// Plausible Argon2id-Parameter. Der Header liegt ungeschützt auf dem Stick; absurde Werte
/// (z. B. m = u32::MAX) würden `Params::new` paniken lassen → lokaler DoS über einen manipulierten Stick.
fn kdf_params_ok(m: u32, t: u32, p: u32) -> bool {
    (8..=1 << 20).contains(&m) && (1..=64).contains(&t) && (1..=64).contains(&p)
}

fn kdf(pw: &[u8], salt: &[u8], (m, t, p): (u32, u32, u32)) -> Key {
    let a = Argon2::new(
        Algorithm::Argon2id,
        Version::V0x13,
        Params::new(m, t, p, Some(32)).expect("argon2-params"),
    );
    let mut k = [0u8; 32];
    a.hash_password_into(pw, salt, &mut k).expect("argon2");
    k
}

fn atomic_write(p: &PathBuf, data: &[u8]) -> std::io::Result<()> {
    let tmp = p.with_extension("tmp");
    fs::write(&tmp, data)?;
    fs::rename(&tmp, p)
}

fn ext(name: &str) -> String {
    name.rsplit('.').next().unwrap_or("").to_lowercase()
}

/// Blob-Klartext = 1 Byte Flag (0 roh, 1 deflate) + Daten. Bereits komprimierte Formate werden nicht erneut gepackt.
fn pack(name: &str, data: &[u8]) -> Vec<u8> {
    let skip = [
        "zip", "gz", "xz", "7z", "rar", "zst", "bz2", "jpg", "jpeg", "png", "gif", "webp", "mp3",
        "mp4", "webm", "ogg", "mkv", "avif",
    ];
    if !skip.contains(&ext(name).as_str()) {
        let mut e = DeflateEncoder::new(Vec::new(), Compression::new(4));
        if e.write_all(data).is_ok() {
            if let Ok(c) = e.finish() {
                if c.len() < data.len() {
                    return [&[1u8][..], &c].concat();
                }
            }
        }
    }
    [&[0u8][..], data].concat()
}

fn unpack(buf: &[u8]) -> Option<Vec<u8>> {
    match buf.first()? {
        0 => Some(buf[1..].to_vec()),
        1 => {
            let mut out = Vec::new();
            DeflateDecoder::new(&buf[1..]).read_to_end(&mut out).ok()?;
            Some(out)
        }
        _ => None,
    }
}

fn hdr_name(dir: &std::path::Path) -> PathBuf {
    dir.join("vault.json")
}

impl St {
    fn save_index(&self) {
        let key = self.key.as_ref().expect("gesperrt");
        let json = serde_json::to_vec(&self.items).unwrap();
        atomic_write(&self.dir.join("index.enc"), &seal(key, "index", &json))
            .expect("index schreiben");
    }

    fn header(&self) -> Option<Header2> {
        serde_json::from_slice(&fs::read(hdr_name(&self.dir)).ok()?).ok()
    }

    fn write_header(&self, h: &Header2) {
        atomic_write(&hdr_name(&self.dir), &serde_json::to_vec_pretty(h).unwrap())
            .expect("header schreiben");
    }

    /// Neues Passwort um den Vault-Key wickeln (neues Salt, aktuelle KDF-Parameter).
    fn rewrap(&self, vk: &Key, pw: &str, rec_wrap: String) {
        let salt = rand_bytes::<16>();
        let kek = kdf(pw.as_bytes(), &salt, KDF);
        self.write_header(&Header2 {
            v: 2,
            m: KDF.0,
            t: KDF.1,
            p: KDF.2,
            salt: hex::encode(salt),
            wrap: hex::encode(seal(&kek, "vk", vk)),
            rec_wrap,
        });
    }

    /// Legt einen neuen Tresor an und liefert den Recovery-Key (wird nur dieses eine Mal angezeigt).
    fn create(&mut self, pw: &str) -> Option<String> {
        if !self.drive.ok {
            return None; // nie auf SSD/HDD, nur auf USB-Sticks
        }
        fs::create_dir_all(&self.dir).expect("vault-Ordner");
        let (vk, rk) = (rand_bytes::<32>(), rand_bytes::<32>());
        self.rewrap(&vk, pw, hex::encode(seal(&rk, "vk-rec", &vk)));
        self.key = Some(vk);
        self.items.clear();
        self.save_index();
        Some(hex::encode(rk))
    }

    fn load(&mut self, vk: Key) -> bool {
        let raw = fs::read(self.dir.join("index.enc")).unwrap_or_default();
        let Some(items) = open(&vk, "index", &raw).and_then(|p| serde_json::from_slice(&p).ok())
        else {
            return false;
        };
        self.items = items;
        self.key = Some(vk);
        if self.purge_old(now()) > 0 {
            self.save_index(); // abgelaufene Papierkorb-Einträge endgültig entfernen
        }
        true
    }

    fn vault_key(&self, pw: &str) -> Option<Key> {
        let h = self.header()?;
        if !kdf_params_ok(h.m, h.t, h.p) {
            return None;
        }
        let kek = kdf(pw.as_bytes(), &hex::decode(&h.salt).ok()?, (h.m, h.t, h.p));
        open(&kek, "vk", &hex::decode(&h.wrap).ok()?)?
            .try_into()
            .ok()
    }

    fn unlock(&mut self, pw: &str) -> bool {
        let ok = self.vault_key(pw).is_some_and(|vk| self.load(vk));
        if !ok {
            std::thread::sleep(std::time::Duration::from_millis(800)); // Bremse gegen Raten
        }
        ok
    }

    fn change_password(&self, old: &str, new: &str) -> bool {
        let (Some(vk), Some(h)) = (self.vault_key(old), self.header()) else {
            return false;
        };
        if new.chars().count() < 8 || Some(vk) != self.key {
            return false;
        }
        self.rewrap(&vk, new, h.rec_wrap);
        self.sync_backup_headers();
        true
    }

    /// Passwort vergessen: Recovery-Key entschlüsselt den Vault-Key, dann wird ein neues Passwort gesetzt.
    fn recover(&mut self, rk_text: &str, new_pw: &str) -> bool {
        let hexd: String = rk_text.chars().filter(|c| c.is_ascii_hexdigit()).collect();
        let (Some(h), Ok(rk)) = (self.header(), hex::decode(hexd)) else {
            return false;
        };
        let Ok(rk) = Key::try_from(rk) else {
            return false;
        };
        let Some(vk) = hex::decode(&h.rec_wrap)
            .ok()
            .and_then(|w| open(&rk, "vk-rec", &w))
            .and_then(|v| Key::try_from(v).ok())
        else {
            std::thread::sleep(std::time::Duration::from_millis(800));
            return false;
        };
        if new_pw.chars().count() < 8 || !self.load(vk) {
            return false;
        }
        self.rewrap(&vk, new_pw, h.rec_wrap);
        self.sync_backup_headers();
        true
    }
}

impl St {
    fn remove_blob(&self, id: &str) {
        let _ = fs::remove_file(self.dir.join(format!("{id}.bin")));
    }

    /// Übernimmt die Felder aus `n`; ein geändertes Geheimnis wandert in den Verlauf.
    fn apply_update(&mut self, id: &str, n: Item, now: u64) -> Option<Item> {
        let it = self.items.iter_mut().find(|i| i.id == id)?;
        if n.secret != it.secret && !it.secret.is_empty() {
            it.history.push(Hist {
                ts: now,
                secret: it.secret.clone(),
            });
            let extra = it.history.len().saturating_sub(HISTORY_MAX);
            it.history.drain(..extra);
        }
        (
            it.name, it.user, it.secret, it.url, it.note, it.tags, it.totp, it.fav, it.extra,
        ) = (
            n.name, n.user, n.secret, n.url, n.note, n.tags, n.totp, n.fav, n.extra,
        );
        it.mtime = now;
        Some(it.clone())
    }

    /// Aktiver Eintrag → Papierkorb; Eintrag im Papierkorb → endgültig gelöscht. false = nicht gefunden.
    fn delete(&mut self, id: &str, now: u64) -> bool {
        let Some(pos) = self.items.iter().position(|i| i.id == id) else {
            return false;
        };
        if self.items[pos].deleted == 0 {
            self.items[pos].deleted = now;
        } else {
            let it = self.items.remove(pos);
            self.remove_blob(&it.id);
        }
        true
    }

    fn restore(&mut self, id: &str, now: u64) -> bool {
        match self.items.iter_mut().find(|i| i.id == id && i.deleted > 0) {
            Some(it) => {
                it.deleted = 0;
                it.mtime = now;
                true
            }
            None => false,
        }
    }

    /// Entfernt alle Einträge im Papierkorb endgültig; liefert die Anzahl.
    fn empty_trash(&mut self) -> usize {
        let gone: Vec<String> = self
            .items
            .iter()
            .filter(|i| i.deleted > 0)
            .map(|i| i.id.clone())
            .collect();
        self.items.retain(|i| i.deleted == 0);
        gone.iter().for_each(|id| self.remove_blob(id));
        gone.len()
    }

    /// Löscht Einträge, die länger als TRASH_DAYS im Papierkorb liegen.
    fn purge_old(&mut self, now: u64) -> usize {
        let old: Vec<String> = self
            .items
            .iter()
            .filter(|i| i.deleted > 0 && now.saturating_sub(i.deleted) > TRASH_DAYS * 86400)
            .map(|i| i.id.clone())
            .collect();
        self.items.retain(|i| !old.contains(&i.id));
        old.iter().for_each(|id| self.remove_blob(id));
        old.len()
    }

    /// Neuer Recovery-Key (der alte wird ungültig). Verlangt das richtige Master-Passwort; gibt den Key einmalig als Hex zurück.
    fn rotate_recovery(&mut self, pw: &str) -> Option<String> {
        let vk = self.key?;
        if self.vault_key(pw)? != vk {
            std::thread::sleep(std::time::Duration::from_millis(800));
            return None;
        }
        let mut h = self.header()?;
        let rk = rand_bytes::<32>();
        h.rec_wrap = hex::encode(seal(&rk, "vk-rec", &vk));
        self.write_header(&h);
        self.sync_backup_headers();
        Some(hex::encode(rk))
    }

    /// Schreibt die aktuelle Schlüssel-Hülle (vault.json) in alle Sicherungen auf dem Stick: so bleiben alte Passwörter/Recovery-Keys
    /// nicht über alte Sicherungen gültig. Kopien, die außerhalb des Sticks liegen, lassen sich damit nicht zurückrufen.
    fn sync_backup_headers(&self) {
        let Ok(h) = fs::read(hdr_name(&self.dir)) else {
            return;
        };
        for e in fs::read_dir(self.backups_dir())
            .into_iter()
            .flatten()
            .flatten()
        {
            if valid_backup_name(&e.file_name().to_string_lossy()).is_some()
                && e.path().join("vault.json").exists()
            {
                let _ = fs::write(e.path().join("vault.json"), &h);
            }
        }
    }

    fn backups_dir(&self) -> PathBuf {
        self.dir
            .parent()
            .map(|p| p.join("backups"))
            .unwrap_or_else(|| self.dir.join("backups"))
    }

    /// Kopiert die (bereits verschlüsselten) Tresor-Dateien nach backups/backup-<unix>-<hex>.
    /// Zufallssuffix: zwei Sicherungen in derselben Sekunde dürfen sich nicht überschreiben, sonst
    /// zerstört das Sicherheitsnetz beim Zurückspielen die Quelle.
    fn create_backup(&self, now: u64) -> Result<(String, usize, u64), String> {
        let name = format!("backup-{now}-{}", rand_hex(2));
        let to = self.backups_dir().join(&name);
        fs::create_dir_all(&to).map_err(|e| e.to_string())?;
        let (mut n, mut bytes) = (0, 0);
        for e in fs::read_dir(&self.dir)
            .map_err(|e| e.to_string())?
            .flatten()
        {
            let f = e.file_name().to_string_lossy().into_owned();
            if e.file_type().is_ok_and(|t| t.is_file())
                && (f == "index.enc"
                    || f == "vault.json"
                    || f == "bw-state.enc"
                    || f.ends_with(".bin"))
            {
                bytes += fs::copy(e.path(), to.join(&f)).map_err(|e| e.to_string())?;
                n += 1;
            }
        }
        Ok((name, n, bytes))
    }

    fn list_backups(&self) -> Vec<serde_json::Value> {
        let mut out: Vec<(u64, serde_json::Value)> = vec![];
        for e in fs::read_dir(self.backups_dir())
            .into_iter()
            .flatten()
            .flatten()
        {
            let name = e.file_name().to_string_lossy().into_owned();
            let Some(ts) = valid_backup_name(&name) else {
                continue;
            };
            let (mut n, mut bytes) = (0, 0u64);
            for f in fs::read_dir(e.path()).into_iter().flatten().flatten() {
                n += 1;
                bytes += f.metadata().map(|m| m.len()).unwrap_or(0);
            }
            out.push((
                ts,
                serde_json::json!({ "name": name, "ts": ts, "files": n, "bytes": bytes }),
            ));
        }
        out.sort_by(|a, b| b.0.cmp(&a.0));
        out.into_iter().map(|x| x.1).collect()
    }

    fn delete_backup(&self, name: &str) -> bool {
        valid_backup_name(name).is_some()
            && fs::remove_dir_all(self.backups_dir().join(name)).is_ok()
    }

    /// Spielt eine Sicherung zurück (Index + Dateien). Vorher wird der aktuelle Stand gesichert. Header/Passwort bleiben unverändert.
    fn restore_backup(&mut self, name: &str, now: u64) -> Result<(), String> {
        valid_backup_name(name).ok_or("ungültiger Name")?;
        let vk = self.key.ok_or("gesperrt")?;
        let from = self.backups_dir().join(name);
        let idx = fs::read(from.join("index.enc"))
            .map_err(|_| "Sicherung enthält keinen Index".to_string())?;
        if open(&vk, "index", &idx).is_none() {
            return Err("Die Sicherung gehört zu einem anderen Tresor-Schlüssel".into());
        }
        self.create_backup(now)?; // Sicherheitsnetz: aktueller Stand bleibt als eigene Sicherung erhalten
        for e in fs::read_dir(&self.dir)
            .map_err(|e| e.to_string())?
            .flatten()
        {
            if e.file_name().to_string_lossy().ends_with(".bin") {
                let _ = fs::remove_file(e.path());
            }
        }
        for e in fs::read_dir(&from).map_err(|e| e.to_string())?.flatten() {
            let f = e.file_name().to_string_lossy().into_owned();
            if f == "index.enc" || f == "bw-state.enc" || f.ends_with(".bin") {
                fs::copy(e.path(), self.dir.join(&f)).map_err(|e| e.to_string())?;
            }
        }
        if self.load(vk) {
            Ok(())
        } else {
            Err("Wiederherstellung fehlgeschlagen".into())
        }
    }
}

/// "backup-<unix>" oder "backup-<unix>-<hex>" → Zeitstempel; alles andere (auch Pfadtrenner) wird abgelehnt.
fn valid_backup_name(n: &str) -> Option<u64> {
    let rest = n.strip_prefix("backup-")?;
    let (ts, suffix) = match rest.split_once('-') {
        Some((ts, s)) => (ts, Some(s)),
        None => (rest, None),
    };
    if ts.is_empty() || !ts.chars().all(|c| c.is_ascii_digit()) {
        return None;
    }
    if suffix.is_some_and(|s| s.is_empty() || !s.chars().all(|c| c.is_ascii_hexdigit())) {
        return None;
    }
    ts.parse().ok()
}

/// CSP je Inhaltstyp. HTML bekommt `frame-ancestors 'none'` (kein Clickjacking durch fremde Seiten).
fn csp_for(ctype: &str) -> &'static str {
    if ctype.starts_with("text/html") {
        "default-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; worker-src blob:; frame-ancestors 'none'"
    } else {
        "sandbox; default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'"
    }
}

fn reply(code: u16, ctype: &str, body: Vec<u8>) -> Resp {
    let mut r = Response::from_data(body).with_status_code(code);
    for (k, v) in [
        ("Content-Type", ctype),
        ("Cache-Control", "no-store"),
        ("X-Content-Type-Options", "nosniff"),
        ("Content-Security-Policy", csp_for(ctype)),
    ] {
        r.add_header(Header::from_bytes(k, v).unwrap());
    }
    r
}

fn json<T: Serialize>(v: &T) -> Resp {
    reply(200, "application/json", serde_json::to_vec(v).unwrap())
}
fn text(code: u16, s: &str) -> Resp {
    reply(code, "text/plain", s.as_bytes().to_vec())
}

fn mime(name: &str) -> &'static str {
    match ext(name).as_str() {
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

fn header_val(rq: &Request, name: &'static str) -> String {
    rq.headers()
        .iter()
        .find(|h| h.field.equiv(name))
        .map(|h| h.value.as_str().to_string())
        .unwrap_or_default()
}

fn cookie_token(rq: &Request, port: u16) -> Option<String> {
    let pre = format!("t{port}=");
    header_val(rq, "Cookie")
        .split(';')
        .find_map(|p| p.trim().strip_prefix(pre.as_str()).map(String::from))
}

fn body(rq: &mut Request) -> Vec<u8> {
    if let Some(b) = PREBODY.with(|p| p.borrow_mut().take()) {
        return b; // Netzwerk-Anfrage: kleiner Inhalt wurde schon außerhalb der Hauptschleife gelesen
    }
    let mut b = Vec::new();
    let _ = rq.as_reader().read_to_end(&mut b); // Länge wurde in handle() begrenzt
    b
}

/// Eintrag beim Massen-Import; `content` ist der Inhalt einer Notiz (kind "text").
#[derive(Deserialize)]
struct Bulk {
    #[serde(flatten)]
    item: Item,
    #[serde(default)]
    content: Option<String>,
}

fn now() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

/// Normalisiert einen neuen Eintrag: alle Server-Felder werden gesetzt, vom Client gelieferte
/// Werte werden überschrieben. Sonst könnte ein POST einen Eintrag direkt in den Papierkorb legen
/// (unsichtbar, wird nie aufgeräumt) oder einen falschen Verlauf einschleusen.
fn fresh_item(mut it: Item, ts: u64) -> Item {
    it.id = rand_hex(8);
    (it.size, it.stored, it.ts) = (0, 0, ts);
    (it.mtime, it.deleted, it.history) = (ts, 0, Vec::new());
    it
}

#[derive(Deserialize)]
struct Pair {
    #[serde(default)]
    a: String,
    #[serde(default)]
    b: String,
}

/// Sekunden bis zum nächsten erlaubten Anmeldeversuch (nach 5 Fehlversuchen immer länger).
/// Am Gerät ein einziger Zähler (`who == 0`); im Netzwerk je Quell-IP, damit ein Angreifer nicht
/// den legitimen Nutzer aussperrt.
fn throttled(st: &St, who: usize, ip: Option<&str>) -> Option<u64> {
    let n = now();
    let (_, until) = if who == 0 {
        st.fails
    } else {
        match ip.and_then(|i| st.lan_fails.get(i)) {
            Some(f) => *f,
            None => return None,
        }
    };
    (until > n).then(|| until - n)
}

fn failed(st: &mut St, who: usize, ip: Option<&str>) {
    // Ein Eintrag je Quell-IP; die Map wächst nur mit unterschiedlichen Absenderadressen
    // (TCP-Quell-IPs sind nicht fälschbar). shortcut: harte Obergrenze, danach komplett leeren.
    if who == 1 && st.lan_fails.len() > 4096 {
        st.lan_fails.clear();
    }
    let f = if who == 0 {
        &mut st.fails
    } else {
        st.lan_fails
            .entry(ip.unwrap_or("?").to_string())
            .or_insert((0, 0))
    };
    f.0 += 1;
    if f.0 >= 5 {
        f.1 = now() + (1u64 << (f.0 - 4).min(10)); // 2, 4, 8 … höchstens 1024 Sekunden (17 Minuten)
    }
    if who == 1 {
        st.lan_last_ip = ip.map(String::from);
        st.lan_alerts += 1;
    }
}

/// Nach erfolgreicher Anmeldung den Zähler der betreffenden Quelle zurücksetzen.
fn reset_fails(st: &mut St, who: usize, ip: Option<&str>) {
    if who == 0 {
        st.fails = (0, 0);
    } else {
        st.lan_fails.remove(ip.unwrap_or("?"));
    }
}

const LAN_PORT: u16 = 47832;

fn lan_auto_flag(st: &St) -> bool {
    fs::read(st.dir.join("net.json"))
        .ok()
        .and_then(|b| serde_json::from_slice::<serde_json::Value>(&b).ok())
        .is_some_and(|v| v["auto"] == true)
}

/// Beim Entsperren am Gerät den Netzwerk-Zugang einschalten, wenn der Nutzer das so eingestellt hat.
fn lan_auto(st: &mut St) {
    if st.lan.is_none() && lan_auto_flag(st) {
        if let Err(e) = lan_enable(st) {
            log(&format!("Netzwerk-Zugang nicht gestartet: {e}"));
        }
    }
}

/// UFW ist eingeschaltet (Konfiguration, lesbar ohne Root). UFW kann Verbindungen blocken, selbst wenn firewalld den Port offen hält.
fn ufw_enabled() -> bool {
    cfg!(target_os = "linux")
        && fs::read_to_string("/etc/ufw/ufw.conf").is_ok_and(|t| {
            t.lines()
                .any(|l| l.trim().eq_ignore_ascii_case("ENABLED=yes"))
        })
}

/// Firewall des Rechners (nur Linux): "ufw" (aktiv, Port evtl. gesperrt), "open"/"closed" (firewalld), "none" (keine bekannte Firewall) oder "unknown".
fn firewall_state(port: u16) -> &'static str {
    if !cfg!(target_os = "linux") {
        return "unknown";
    }
    if ufw_enabled() {
        return "ufw";
    }
    let run = |args: &[&str]| Command::new("firewall-cmd").args(args).output();
    match run(&["--state"]) {
        Ok(o) if String::from_utf8_lossy(&o.stdout).trim() == "running" => {
            match run(&[&format!("--query-port={port}/tcp")]) {
                Ok(o) if o.status.success() => "open",
                Ok(_) => "closed",
                Err(_) => "unknown",
            }
        }
        _ => "none",
    }
}

/// UFW-Regeln: Port nur für das eigene Heimnetz (/24 jeder eigenen Adresse) freigeben.
fn ufw_rules(ips: &[std::net::Ipv4Addr], port: u16) -> Vec<Vec<String>> {
    let mut nets: Vec<String> = ips
        .iter()
        .map(|a| {
            let o = a.octets();
            format!("{}.{}.{}.0/24", o[0], o[1], o[2])
        })
        .collect();
    nets.sort();
    nets.dedup();
    nets.into_iter()
        .map(|n| {
            [
                "ufw",
                "allow",
                "from",
                &n,
                "to",
                "any",
                "port",
                &port.to_string(),
                "proto",
                "tcp",
            ]
            .map(String::from)
            .to_vec()
        })
        .collect()
}

/// Port in der Firewall öffnen (UFW oder firewalld; das Passwortfenster des Systems fragt den Nutzer am Gerät). Bei firewalld nur bis zum Neustart.
fn firewall_open(port: u16) -> Result<(), String> {
    let cmds: Vec<Vec<String>> = if ufw_enabled() {
        ufw_rules(&net::local_ips(), port)
    } else {
        vec![vec![
            "firewall-cmd".into(),
            format!("--add-port={port}/tcp"),
        ]]
    };
    for args in cmds {
        let o = Command::new("pkexec")
            .args(&args)
            .output()
            .map_err(|e| format!("pkexec nicht verfügbar: {e}"))?;
        if !o.status.success() {
            return Err(format!(
                "Firewall nicht geändert: {}",
                String::from_utf8_lossy(&o.stderr).trim()
            ));
        }
    }
    Ok(())
}

fn lan_info(st: &St) -> serde_json::Value {
    let urls: Vec<String> = st.lan.as_ref().map_or(vec![], |l| {
        let mut v: Vec<String> = net::local_ips()
            .iter()
            .map(|a| format!("https://{a}:{}", l.port))
            .collect();
        if let Some(h) = net::hostname() {
            v.push(format!("https://{h}:{}", l.port));
        }
        v
    });
    serde_json::json!({
        "on": st.lan.is_some(), "port": st.lan.as_ref().map(|l| l.port), "urls": urls,
        "fp": st.lan.as_ref().map(|l| l.fp.clone()), "auto": lan_auto_flag(st),
        "ips": net::local_ips().len(), "port_wanted": LAN_PORT,
        "failed": st.lan_alerts, "last_ip": st.lan_last_ip,
        "seen": st.lan.as_ref().map(|l| l.seen.lock().map(|q| q.iter().rev().map(|(t, ip, w)| serde_json::json!({ "ago": now().saturating_sub(*t), "ip": ip, "what": w })).collect::<Vec<_>>()).unwrap_or_default()),
        "firewall": st.lan.as_ref().map(|l| firewall_state(l.port)),
    })
}

fn lan_disable(st: &mut St) {
    if let Some(l) = st.lan.take() {
        l.stop.store(true, Ordering::Relaxed);
        let _ = std::net::TcpStream::connect(("127.0.0.1", l.port)); // weckt die Vorschaltung, damit sie den Port freigibt
        l.server.unblock();
    }
}

fn lan_enable(st: &mut St) -> Result<(), String> {
    if st.lan.is_some() {
        return Ok(());
    }
    let key = st.key.ok_or("Tresor ist gesperrt")?;
    let tx = st.lan_tx.clone().ok_or("nicht verfügbar")?;
    let names = net::local_names();
    if net::local_ips().is_empty() {
        return Err("Kein privates Netzwerk gefunden (WLAN oder Kabel verbinden).".into());
    }
    let file = st.dir.join("tls.enc");
    let t = now();
    let cert = match fs::read(&file)
        .ok()
        .and_then(|raw| open(&key, "tls", &raw))
        .and_then(|p| serde_json::from_slice::<net::Cert>(&p).ok())
        .filter(|c| net::cert_usable(c, &names, t))
    {
        Some(c) => c,
        None => {
            let c = net::make_cert(&names, t)?;
            let sealed = seal(
                &key,
                "tls",
                &serde_json::to_vec(&c).map_err(|e| e.to_string())?,
            );
            atomic_write(&file, &sealed).map_err(|e| e.to_string())?;
            c
        }
    };
    // Interner HTTPS-Server nur auf Loopback; davor die Vorschaltung auf dem öffentlichen Port
    let server = Server::new(ServerConfig {
        addr: ConfigListenAddr::from_socket_addrs(("127.0.0.1", 0)).map_err(|e| e.to_string())?,
        ssl: Some(SslConfig {
            certificate: cert.cert_pem.clone().into_bytes(),
            private_key: cert.key_pem.clone().into_bytes(),
        }),
    })
    .map_err(|e| e.to_string())?;
    let inner = server.server_addr().to_ip().ok_or("Adresse")?.port();
    let front = std::net::TcpListener::bind(("0.0.0.0", LAN_PORT))
        .or_else(|_| std::net::TcpListener::bind(("0.0.0.0", 0))) // Port belegt: freien nehmen
        .map_err(|e| e.to_string())?;
    let port = front.local_addr().map_err(|e| e.to_string())?.port();
    let server = Arc::new(server);
    let s2 = server.clone();
    std::thread::spawn(move || lan_listener(s2, tx));
    let peers: net::Peers = Arc::default();
    let seen: net::Seen = Arc::default();
    let stop = Arc::new(std::sync::atomic::AtomicBool::new(false));
    {
        let (p, v, s) = (peers.clone(), seen.clone(), stop.clone());
        std::thread::spawn(move || net::run_front(front, inner, port, p, v, s));
    }
    log(&format!(
        "Netzwerk-Zugang an: https://…:{port}/ (nur private Netze)"
    ));
    st.lan = Some(Lan {
        server,
        port,
        fp: cert.fp,
        peers,
        seen,
        stop,
    });
    Ok(())
}

static PENDING: AtomicUsize = AtomicUsize::new(0);

/// Nimmt Netzwerk-Anfragen an. Kleine Inhalte werden hier gelesen, damit ein stockender Client die Hauptschleife nicht blockiert.
fn lan_listener(server: Arc<Server>, tx: mpsc::Sender<Job>) {
    for rq in server.incoming_requests() {
        if PENDING.load(Ordering::Relaxed) >= 64 {
            let _ = rq.respond(text(503, "ausgelastet"));
            continue;
        }
        PENDING.fetch_add(1, Ordering::Relaxed);
        let tx = tx.clone();
        std::thread::spawn(move || {
            let mut rq = rq;
            let chunked = rq
                .headers()
                .iter()
                .any(|h| h.field.equiv("Transfer-Encoding"));
            let small = !chunked && rq.body_length().is_some_and(|n| n <= MAX_SMALL);
            let body = (*rq.method() != Method::Get && small).then(|| {
                let mut b = Vec::new();
                let _ = rq
                    .as_reader()
                    .take(MAX_SMALL as u64 + 1)
                    .read_to_end(&mut b);
                b
            });
            PENDING.fetch_sub(1, Ordering::Relaxed);
            let _ = tx.send(Job {
                rq,
                lan: true,
                body,
                _conn: None,
            });
        });
    }
}

fn handle(st: &mut St, rq: &mut Request, lan: bool) -> Resp {
    // lp: Port dieser Verbindung (Gerät: fester Port, Netzwerk: HTTPS-Port)
    let lp = if lan {
        st.lan.as_ref().map_or(0, |l| l.port)
    } else {
        st.port
    };
    let host = header_val(rq, "Host");
    // Netzwerk: echte Client-Adresse aus der Vorschaltung (ohne Eintrag, z. B. direkter Zugriff auf den internen Port: abweisen)
    let peer: Option<std::net::SocketAddr> = if lan {
        rq.remote_addr().and_then(|a| {
            st.lan
                .as_ref()
                .and_then(|l| l.peers.lock().ok().and_then(|m| m.get(&a.port()).copied()))
        })
    } else {
        None
    };
    if lan {
        // Netzwerk: nur Clients aus privaten Netzen und nur bekannte Host-Namen
        if !peer.is_some_and(|a| net::is_private(a.ip())) {
            return text(403, "netz");
        }
        if lp == 0 || !net::host_ok(&host, lp) {
            return text(403, "host");
        }
    } else {
        // Mehrbenutzer-Rechner: Loopback-Ports sind für alle Benutzer offen, daher nur Verbindungen desselben Benutzers
        if rq
            .remote_addr()
            .is_some_and(|a| peer::is_other_user(st.port, a.port()))
        {
            return text(403, "anderer Benutzer");
        }
        // Schutz gegen DNS-Rebinding: nur echte Loopback-Hosts
        if host != format!("127.0.0.1:{lp}") && host != format!("localhost:{lp}") {
            return text(403, "host");
        }
    }
    let method = rq.method().clone();
    let url = rq.url().split('?').next().unwrap_or("").to_string();
    let parts: Vec<&str> = url.trim_matches('/').split('/').collect();
    // Über das Netzwerk nie: Beenden, Stick formatieren, Bitwarden-CLI, Netzwerk-Einstellungen
    if lan
        && matches!(
            parts.as_slice(),
            ["api", "quit"] | ["api", "setup", ..] | ["api", "bw", ..] | ["api", "lan", ..]
        )
    {
        return text(403, "nur am Gerät");
    }

    if method != Method::Get {
        // CSRF: Browser senden bei Schreibzugriffen immer Origin; nur unsere eigene Seite ist erlaubt
        let scheme = if lan { "https" } else { "http" };
        if header_val(rq, "Origin") != format!("{scheme}://{host}") {
            return text(403, "origin");
        }
        // Eigener Header: Fremdseiten müssten dafür eine CORS-Vorabprüfung bestehen, die der Server nie freigibt
        if header_val(rq, "X-Usbvault") != "1" {
            return text(403, "header");
        }
        // Größenlimit schon vor dem Lesen (auch vor dem Login); chunked wird abgelehnt, fehlende Länge = kein Body
        let max = match (&method, parts.as_slice()) {
            (Method::Put, [_, "blob", _]) => MAX_BLOB,
            (Method::Post, ["api", "items"]) => MAX_BULK,
            _ => MAX_SMALL,
        };
        let chunked = rq
            .headers()
            .iter()
            .any(|h| h.field.equiv("Transfer-Encoding"));
        if chunked || rq.body_length().is_some_and(|n| n > max) {
            return text(413, "zu gross");
        }
    }

    let session = |st: &St, rq: &Request| {
        st.key.is_some() && cookie_token(rq, lp).is_some_and(|t| st.tokens.contains(&t))
    };
    let start_session = |st: &mut St, mut r: Resp| {
        let t = rand_hex(16);
        if st.tokens.len() >= 8 {
            st.tokens.remove(0);
        }
        st.tokens.push(t.clone());
        let secure = if lan { "; Secure" } else { "" };
        r.add_header(
            Header::from_bytes(
                "Set-Cookie",
                format!("t{lp}={t}; HttpOnly; SameSite=Strict; Path=/{secure}"),
            )
            .unwrap(),
        );
        r
    };
    let sip: Option<String> = peer.map(|a| a.ip().to_string());

    match (&method, parts.as_slice()) {
        (Method::Get, [""]) => {
            return reply(
                200,
                "text/html; charset=utf-8",
                include_bytes!("../ui/dist/index.html").to_vec(),
            );
        }
        (Method::Get, ["api", "state"]) => {
            let authed = session(st, rq);
            // Über das Netzwerk ohne Sitzung keine Laufwerksdaten preisgeben (werden nur am Gerät gebraucht).
            let drive = if lan && !authed {
                serde_json::json!({ "ok": false, "kind": "", "device": "" })
            } else {
                serde_json::to_value(&st.drive).unwrap_or_default()
            };
            return json(&serde_json::json!({
                "exists": hdr_name(&st.dir).exists(),
                "legacy": st.dir.join("salt").exists() && !hdr_name(&st.dir).exists(),
                "unlocked": authed,
                "dir": if lan { String::new() } else { st.dir.display().to_string() },
                "lan": lan,
                "port": lp,
                "drive": drive,
                "platform": { "os": std::env::consts::OS, "arch": std::env::consts::ARCH, "version": env!("CARGO_PKG_VERSION") },
            }));
        }
        (Method::Post, ["api", "unlock"]) => {
            let pw = String::from_utf8_lossy(&body(rq)).to_string();
            let who = usize::from(lan);
            if let Some(w) = throttled(st, who, sip.as_deref()) {
                return text(
                    429,
                    &format!("Zu viele Versuche. Bitte {w} Sekunden warten."),
                );
            }
            if st.dir.join("salt").exists() && !hdr_name(&st.dir).exists() {
                return text(409, "Alter Tresor (v1) – bitte Ordner vault/ umbenennen");
            }
            let rec = if hdr_name(&st.dir).exists() {
                if !st.unlock(&pw) {
                    failed(st, who, sip.as_deref());
                    return text(403, "falsches Passwort");
                }
                None
            } else {
                if lan {
                    return text(403, "Einen Tresor kann man nur am Gerät selbst anlegen.");
                }
                if pw.chars().count() < 8 {
                    return text(400, "Passwort zu kurz (min. 8 Zeichen)");
                }
                let Some(rk) = st.create(&pw) else {
                    return text(
                        403,
                        &format!(
                            "Ein Tresor darf nur auf einem USB-Stick angelegt werden. Dieser Ordner liegt auf: {}.",
                            st.drive.kind
                        ),
                    );
                };
                Some(rk)
            };
            reset_fails(st, who, sip.as_deref());
            if !lan {
                lan_auto(st);
            }
            return start_session(st, json(&serde_json::json!({ "recovery": rec })));
        }
        (Method::Post, ["api", "recover"]) => {
            let Ok(p) = serde_json::from_slice::<Pair>(&body(rq)) else {
                return text(400, "json");
            };
            let who = usize::from(lan);
            if let Some(w) = throttled(st, who, sip.as_deref()) {
                return text(
                    429,
                    &format!("Zu viele Versuche. Bitte {w} Sekunden warten."),
                );
            }
            if !st.recover(&p.a, &p.b) {
                failed(st, who, sip.as_deref());
                return text(403, "Recovery-Key ungültig");
            }
            reset_fails(st, who, sip.as_deref());
            if !lan {
                lan_auto(st);
            }
            return start_session(st, text(200, "ok"));
        }
        _ => {}
    }

    match (&method, parts.as_slice()) {
        (Method::Post, ["api", "quit"]) => {
            st.quit = true; // Antwort geht noch raus, dann beendet sich die Schleife
            return text(200, "ok");
        }
        (Method::Get, ["api", "setup", "sticks"]) => {
            return match setup::sticks() {
                Ok(list) => json(&serde_json::json!({ "linux": true, "sticks": list })),
                Err(e) => json(
                    &serde_json::json!({ "linux": cfg!(target_os = "linux"), "sticks": [], "error": e }),
                ),
            };
        }
        (Method::Post, ["api", "setup", "format"]) => {
            #[derive(Deserialize)]
            struct Req {
                dev: String,
                confirm: String,
                #[serde(default)]
                dry: bool,
            }
            let Ok(r) = serde_json::from_slice::<Req>(&body(rq)) else {
                return text(400, "json");
            };
            if r.confirm != "FORMATIEREN" {
                return text(400, "Bestätigung fehlt");
            }
            return match setup::format_install(&r.dev, r.dry) {
                Ok(log) => json(&serde_json::json!({ "log": log })),
                Err(e) => text(409, &e),
            };
        }
        _ => {}
    }

    // alles Weitere nur mit gültigem Token
    let Some(key) = st.key else {
        return text(401, "gesperrt");
    };
    if !session(st, rq) {
        return text(401, "gesperrt");
    }

    match (&method, parts.as_slice()) {
        (Method::Post, ["api", "bw", op]) => {
            #[derive(Deserialize)]
            struct R {
                port: u16,
                #[serde(default)]
                password: String,
                #[serde(default)]
                client_id: String,
                #[serde(default)]
                client_secret: String,
                #[serde(default)]
                server: String,
                #[serde(default)]
                email: String,
                #[serde(default)]
                method: String,
                #[serde(default)]
                code: String,
                #[serde(default)]
                identifier: String,
                #[serde(default)]
                on: bool,
            }
            let Ok(r) = serde_json::from_slice::<R>(&body(rq)) else {
                return text(400, "json");
            };
            if !bw::valid_port(r.port) || r.port == st.port {
                return text(400, "Ungültiger Port");
            }
            let fail = |e: String| text(502, &e);
            let parse = |b: &str| serde_json::from_str::<serde_json::Value>(b).unwrap_or_default();
            let data = if matches!(
                *op,
                "cli" | "login" | "login_password" | "login_sso" | "start"
            ) {
                match bw_data(st) {
                    Ok(d) => d,
                    Err(e) => return fail(e),
                }
            } else {
                PathBuf::new()
            };
            return match *op {
                "status" => match bw::call(r.port, "GET", "/status", None) {
                    Ok((_, b)) => {
                        let st = &parse(&b)["data"]["template"];
                        json(
                            &serde_json::json!({ "status": st["status"], "email": st["userEmail"], "server": st["serverUrl"] }),
                        )
                    }
                    Err(e) => fail(e),
                },
                "unlock" => {
                    let payload = serde_json::json!({ "password": r.password }).to_string();
                    match bw::call(r.port, "POST", "/unlock", Some(&payload)) {
                        Ok((code, b)) => {
                            let v = parse(&b); // der Sitzungsschlüssel ("raw") wird bewusst nicht weitergegeben
                            let ok = code < 300 && v["success"] != false;
                            if ok {
                                st.bw_unlocked = Some(r.port);
                            }
                            json(
                                &serde_json::json!({ "ok": ok, "message": v["message"].as_str().or(v["data"]["title"].as_str()) }),
                            )
                        }
                        Err(e) => fail(e),
                    }
                }
                "items" => {
                    let _ = bw::call(r.port, "POST", "/sync", None); // aktuellen Stand holen; Fehler egal
                    let list = |path: &str| -> Result<Vec<serde_json::Value>, String> {
                        let (code, b) = bw::call(r.port, "GET", path, None)?;
                        let v = parse(&b);
                        if code >= 300 || v["success"] == false {
                            return Err(v["message"]
                                .as_str()
                                .unwrap_or("bw serve meldet einen Fehler (entsperrt?)")
                                .to_string());
                        }
                        Ok(v["data"]["data"]
                            .as_array()
                            .or(v["data"].as_array())
                            .cloned()
                            .unwrap_or_default())
                    };
                    let res = match (list("/list/object/folders"), list("/list/object/items")) {
                        (Ok(folders), Ok(items)) => {
                            json(&serde_json::json!({ "folders": folders, "items": items }))
                        }
                        (Err(e), _) | (_, Err(e)) => fail(e),
                    };
                    if st.bw_unlocked == Some(r.port) {
                        bw_relock(st); // nach dem Laden nicht offen lassen
                    }
                    res
                }
                "cli" => {
                    let c = bw_cli(st);
                    let version = bw::command(&c, &data)
                        .arg("--version")
                        .output()
                        .ok()
                        .filter(|o| o.status.success())
                        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string());
                    // Anmeldestatus (liest nur die lokale Datei, kein Netzwerk): unauthenticated | locked | unlocked
                    let local = version
                        .as_ref()
                        .and_then(|_| bw::command(&c, &data).arg("status").output().ok())
                        .and_then(|o| serde_json::from_slice::<serde_json::Value>(&o.stdout).ok());
                    if let Some(ch) = st.bw_login.as_mut() {
                        if let Ok(Some(status)) = ch.try_wait() {
                            st.bw_sso = Some(status.success());
                            st.bw_login = None;
                            if status.success() {
                                bw_state_save(st);
                            }
                        }
                    }
                    // Passwort-Anmeldung: Zustand abfragen (läuft / wartet auf Code / fertig)
                    let mut pw_kind: Option<&str> = None;
                    let pw = match st.bw_pw.as_mut().map(|p| p.poll()) {
                        None => match &st.bw_pw_done {
                            Some((true, _)) => "done",
                            Some((false, _)) => "failed",
                            None => "none",
                        },
                        Some(bw::PwState::Running) => "running",
                        Some(bw::PwState::NeedsCode(k)) => {
                            pw_kind = Some(k);
                            "needs_code"
                        }
                        Some(bw::PwState::Done(ok, msg)) => {
                            st.bw_pw = None;
                            st.bw_pw_done = Some((ok, msg));
                            if ok {
                                bw_state_save(st); // Anmeldung gleich sichern (falls "merken" aktiv)
                            }
                            if ok { "done" } else { "failed" }
                        }
                    };
                    let pw_message = st.bw_pw_done.as_ref().map(|(_, m)| m.clone());
                    let sso = if st.bw_login.is_some() {
                        "running"
                    } else {
                        match st.bw_sso {
                            Some(true) => "done",
                            Some(false) => "failed",
                            None => "none",
                        }
                    };
                    let sso_message = if sso == "failed" {
                        fs::read_to_string(data.join("sso.log")).ok().and_then(|t| {
                            t.lines()
                                .map(str::trim)
                                .find(|l| !l.is_empty())
                                .map(|l| l.chars().take(200).collect::<String>())
                        })
                    } else {
                        None
                    };
                    json(&serde_json::json!({
                        "sso": sso, "sso_message": sso_message, "pw": pw, "pw_kind": pw_kind, "pw_message": pw_message, "remembered": st.bw_remember,
                        "found": version.is_some(), "bundled": c.bundled, "version": version, "path": c.path.display().to_string(),
                        "login": local.as_ref().and_then(|v| v["status"].as_str()), "email": local.as_ref().and_then(|v| v["userEmail"].as_str()),
                    }))
                }
                "login" => {
                    // Anmeldung per persönlichem API-Schlüssel; die Zugangsdaten gehen nur als Umgebungsvariablen an bw
                    if r.client_id.is_empty() || r.client_secret.is_empty() {
                        return text(400, "client_id und client_secret erforderlich");
                    }
                    let c = bw_cli(st);
                    if let Err(e) = bw_set_server(&c, &data, &r.server) {
                        return text(400, &e);
                    }
                    match bw_login_run(
                        &c,
                        &data,
                        &["login", "--apikey", "--nointeraction"],
                        &[
                            ("BW_CLIENTID", &r.client_id),
                            ("BW_CLIENTSECRET", &r.client_secret),
                        ],
                    ) {
                        Some((ok, message)) => {
                            if ok {
                                bw_state_save(st);
                            }
                            json(&serde_json::json!({ "ok": ok, "message": message }))
                        }
                        None => fail(bw_missing()),
                    }
                }
                "login_password" => {
                    // E-Mail + Master-Passwort. Ein einziger bw-Prozess bleibt offen: verlangt Bitwarden einen Code (Zwei-Faktor oder Bestätigung
                    // eines neuen Geräts), wird er über "login_code" in dieselbe Sitzung geschrieben. Das Passwort geht nur per Umgebungsvariable.
                    if !bw::valid_email(&r.email) || r.password.is_empty() {
                        return text(400, "Gültige E-Mail-Adresse und Passwort erforderlich");
                    }
                    if !bw::valid_method(&r.method) || !bw::valid_code(&r.code) {
                        return text(400, "Ungültige Zwei-Faktor-Angabe");
                    }
                    if bw::code_needs_method(&r.method, &r.code) {
                        return text(
                            400,
                            "Bitte die Zwei-Faktor-Art wählen (E-Mail-Code oder Authenticator-App). Ohne Art ignoriert bw den Code.",
                        );
                    }
                    let c = bw_cli(st);
                    if let Err(e) = bw_set_server(&c, &data, &r.server) {
                        return text(400, &e);
                    }
                    if let Some(mut old) = st.bw_pw.take() {
                        old.kill(); // eine neue Anmeldung ersetzt die alte (verschickt aber eine neue E-Mail)
                    }
                    let mut cmd = bw::command(&c, &data);
                    cmd.args(["login", r.email.as_str(), "--passwordenv", "BW_PASSWORD"])
                        .env("BW_PASSWORD", &r.password)
                        .env_remove("BW_NOINTERACTION");
                    if !r.method.is_empty() {
                        cmd.args(["--method", r.method.as_str()]);
                    }
                    if !r.code.is_empty() {
                        cmd.args(["--code", r.code.as_str()]);
                    }
                    match bw::PwSession::start(cmd) {
                        Ok(sess) => {
                            st.bw_pw = Some(sess);
                            st.bw_pw_done = None;
                            json(&serde_json::json!({ "started": true }))
                        }
                        Err(_) => fail(bw_missing()),
                    }
                }
                "login_code" => {
                    if !bw::valid_code(&r.code) || r.code.is_empty() {
                        return text(400, "Code erforderlich (nur Buchstaben und Ziffern)");
                    }
                    match st.bw_pw.as_mut() {
                        Some(sess) => match sess.send_code(&r.code) {
                            Ok(()) => json(&serde_json::json!({ "sent": true })),
                            Err(e) => fail(e),
                        },
                        None => text(409, "Keine laufende Anmeldung (bitte erneut anmelden)"),
                    }
                }
                "login_sso" => {
                    // Single Sign-On: bw öffnet den Browser; die Anmeldung läuft im Hintergrund, die Oberfläche fragt den Status ab
                    if st.bw_login.is_some() {
                        return json(
                            &serde_json::json!({ "started": false, "message": "SSO-Anmeldung läuft bereits" }),
                        );
                    }
                    if !bw::valid_identifier(&r.identifier) {
                        return text(400, "Ungültige Organisationskennung");
                    }
                    let c = bw_cli(st);
                    if let Err(e) = bw_set_server(&c, &data, &r.server) {
                        return text(400, &e);
                    }
                    let mut args = vec!["login", "--sso"];
                    if !r.identifier.is_empty() {
                        args.push(r.identifier.as_str());
                    }
                    args.push("--nointeraction");
                    let log = fs::File::create(data.join("sso.log"));
                    let mut cmd = bw::command(&c, &data);
                    cmd.args(&args).stdin(std::process::Stdio::null());
                    if let Ok(f) = log.and_then(|f| f.try_clone().map(|g| (f, g))) {
                        cmd.stdout(f.0).stderr(f.1);
                    }
                    match cmd.spawn() {
                        Ok(child) => {
                            st.bw_login = Some(child);
                            st.bw_sso = None;
                            json(&serde_json::json!({ "started": true }))
                        }
                        Err(_) => fail(bw_missing()),
                    }
                }
                "login_cancel" => {
                    if let Some(mut p) = st.bw_pw.take() {
                        p.kill();
                    }
                    st.bw_pw_done = None;
                    if let Some(mut c) = st.bw_login.take() {
                        let _ = c.kill();
                        let _ = c.wait();
                    }
                    st.bw_sso = None;
                    json(&serde_json::json!({ "cancelled": true }))
                }
                "remember" => {
                    st.bw_remember = r.on;
                    if r.on {
                        bw_state_save(st);
                    } else {
                        let _ = fs::remove_file(bw_state_file(st));
                    }
                    json(&serde_json::json!({ "remembered": st.bw_remember }))
                }
                "forget" => {
                    // Abmelden und vergessen: Sitzungen beenden, bw-Zustand und gemerkte Kopie löschen
                    if let Some(mut p) = st.bw_pw.take() {
                        p.kill();
                    }
                    st.bw_pw_done = None;
                    st.bw_sso = None;
                    st.bw_remember = false;
                    let _ = fs::remove_file(bw_state_file(st));
                    if let Some(d) = &st.bw_tmp {
                        for e in fs::read_dir(d).into_iter().flatten().flatten() {
                            let _ = fs::remove_file(e.path());
                        }
                    }
                    json(&serde_json::json!({ "forgotten": true }))
                }
                "start" => {
                    if st.bw_child.is_some() {
                        return json(
                            &serde_json::json!({ "started": false, "message": "läuft bereits (von uns gestartet)" }),
                        );
                    }
                    let c = bw_cli(st);
                    // --hostname 127.0.0.1: ohne Angabe lauscht bw serve auf "localhost", das Node oft nur als IPv6 ([::1]) bindet
                    match bw::command(&c, &data)
                        .args([
                            "serve",
                            "--hostname",
                            "127.0.0.1",
                            "--port",
                            &r.port.to_string(),
                        ])
                        .stdin(std::process::Stdio::null())
                        .stdout(std::process::Stdio::null())
                        .stderr(std::process::Stdio::null())
                        .spawn()
                    {
                        Ok(mut child) => match bw::wait_listening(
                            r.port,
                            &mut child,
                            std::time::Duration::from_secs(25),
                        ) {
                            Ok(()) => {
                                st.bw_child = Some(child);
                                json(&serde_json::json!({ "started": true }))
                            }
                            Err(e) => {
                                let _ = child.kill();
                                let _ = child.wait();
                                fail(format!(
                                    "{e} Melde dich zuerst an (API-Schlüssel, E-Mail + Passwort oder SSO)."
                                ))
                            }
                        },
                        Err(_) => fail(bw_missing()),
                    }
                }
                _ => text(404, "nf"),
            };
        }
        (Method::Post, ["api", "lock"]) => {
            bw_relock(st);
            bw_state_save(st); // Anmeldezustand (Tokens) vor dem Sperren verschlüsselt ablegen
            st.key = None;
            st.items.clear();
            st.tokens.clear();
            text(200, "ok")
        }
        (Method::Get, ["api", "lan"]) => json(&lan_info(st)),
        (Method::Post, ["api", "lan", "enable"]) => match lan_enable(st) {
            Ok(()) => json(&lan_info(st)),
            Err(e) => text(500, &e),
        },
        (Method::Post, ["api", "lan", "firewall"]) => {
            let Some(port) = st.lan.as_ref().map(|l| l.port) else {
                return text(409, "Netzwerk-Zugriff ist aus");
            };
            match firewall_open(port) {
                Ok(()) => json(&lan_info(st)),
                Err(e) => text(500, &e),
            }
        }
        (Method::Post, ["api", "lan", "ack"]) => {
            st.lan_alerts = 0;
            json(&lan_info(st))
        }
        (Method::Post, ["api", "lan", "disable"]) => {
            lan_disable(st);
            json(&lan_info(st))
        }
        (Method::Post, ["api", "lan", "auto"]) => {
            let Ok(p) = serde_json::from_slice::<Pair>(&body(rq)) else {
                return text(400, "json");
            };
            let _ = fs::write(
                st.dir.join("net.json"),
                if p.a == "1" {
                    "{\"auto\":true}"
                } else {
                    "{\"auto\":false}"
                },
            );
            json(&lan_info(st))
        }
        (Method::Post, ["api", "passwd"]) => {
            let Ok(p) = serde_json::from_slice::<Pair>(&body(rq)) else {
                return text(400, "json");
            };
            if st.change_password(&p.a, &p.b) {
                text(200, "ok")
            } else {
                text(403, "Altes Passwort falsch oder neues zu kurz")
            }
        }
        (Method::Get, ["api", "info"]) => {
            let h = st.header();
            let (orig, stored) = st
                .items
                .iter()
                .filter(|i| i.kind != "password")
                .fold((0u64, 0u64), |(o, s), i| (o + i.size, s + i.stored));
            json(&serde_json::json!({
                "cipher": "XChaCha20-Poly1305 (256 Bit)",
                "kdf": h.map(|h| format!("Argon2id {} MiB, t={}, p={}", h.m / 1024, h.t, h.p)),
                "items": st.items.len(), "orig": orig, "stored": stored,
            }))
        }
        (Method::Get, ["api", "items"]) => json(&st.items),
        (Method::Post, ["api", "items"]) => {
            let Ok(list) = serde_json::from_slice::<Vec<Bulk>>(&body(rq)) else {
                return text(400, "json");
            };
            if list.len() > 20_000 {
                return text(413, "zu viele Einträge");
            }
            let ts = now();
            let mut made = Vec::new();
            for b in list {
                let it = b.item;
                if !KINDS.contains(&it.kind.as_str()) || it.kind == "file" {
                    continue; // Dateien nur über den normalen Upload
                }
                let mut it = fresh_item(it, ts);
                if let (Some(c), true) = (b.content, blob_kind(&it.kind)) {
                    let sealed = seal(&key, &it.id, &pack(&it.name, c.as_bytes()));
                    atomic_write(&st.dir.join(format!("{}.bin", it.id)), &sealed)
                        .expect("blob schreiben");
                    (it.size, it.stored) = (c.len() as u64, sealed.len() as u64);
                }
                made.push(it);
            }
            st.items.extend(made.iter().cloned());
            st.save_index(); // einmal für den ganzen Import
            json(&made)
        }
        (Method::Post, ["api", "item"]) => {
            let Ok(it) = serde_json::from_slice::<Item>(&body(rq)) else {
                return text(400, "json");
            };
            if !KINDS.contains(&it.kind.as_str()) {
                return text(400, "kind");
            }
            let it = fresh_item(it, now());
            st.items.push(it.clone());
            st.save_index();
            json(&it)
        }
        (Method::Put, ["api", "item", id]) => {
            let Ok(n) = serde_json::from_slice::<Item>(&body(rq)) else {
                return text(400, "json");
            };
            let Some(out) = st.apply_update(id, n, now()) else {
                return text(404, "nf");
            };
            st.save_index();
            json(&out)
        }
        (Method::Delete, ["api", "item", id]) => {
            // aktiver Eintrag → Papierkorb; Eintrag im Papierkorb → endgültig
            if !st.delete(id, now()) {
                return text(404, "nf");
            }
            st.save_index();
            text(200, "ok")
        }
        (Method::Post, ["api", "item", id, "restore"]) => {
            if !st.restore(id, now()) {
                return text(404, "nf");
            }
            st.save_index();
            text(200, "ok")
        }
        (Method::Post, ["api", "trash", "empty"]) => {
            let n = st.empty_trash();
            st.save_index();
            json(&serde_json::json!({ "removed": n }))
        }
        (Method::Post, ["api", "recovery", "rotate"]) => {
            let Ok(p) = serde_json::from_slice::<Pair>(&body(rq)) else {
                return text(400, "json");
            };
            match st.rotate_recovery(&p.a) {
                Some(rk) => json(&serde_json::json!({ "recovery": rk })),
                None => text(403, "Master-Passwort falsch"),
            }
        }
        (Method::Post, ["api", "backup"]) => match st.create_backup(now()) {
            Ok((name, files, bytes)) => {
                json(&serde_json::json!({ "name": name, "files": files, "bytes": bytes }))
            }
            Err(e) => text(500, &e),
        },
        (Method::Get, ["api", "backups"]) => json(&st.list_backups()),
        (Method::Delete, ["api", "backups", name]) => {
            if st.delete_backup(name) {
                text(200, "ok")
            } else {
                text(404, "nf")
            }
        }
        (Method::Post, ["api", "backups", name, "restore"]) => match st.restore_backup(name, now())
        {
            Ok(()) => text(200, "ok"),
            Err(e) => text(409, &e),
        },
        (Method::Get, ["api", "blob", id]) => {
            // id kommt nur aus dem Index → kein Path-Traversal möglich
            let Some(it) = st.items.iter().find(|i| i.id == *id) else {
                return text(404, "nf");
            };
            let data = match fs::read(st.dir.join(format!("{}.bin", it.id))) {
                Ok(raw) => match open(&key, &it.id, &raw).and_then(|p| unpack(&p)) {
                    Some(d) => d,
                    None => return text(500, "korrupt"),
                },
                Err(_) => Vec::new(), // neues, noch leeres Item
            };
            reply(200, mime(&it.name), data)
        }
        (Method::Put, ["api", "blob", id]) => {
            let data = body(rq);
            let Some(it) = st.items.iter_mut().find(|i| i.id == *id) else {
                return text(404, "nf");
            };
            let sealed = seal(&key, &it.id, &pack(&it.name, &data));
            atomic_write(&st.dir.join(format!("{}.bin", it.id)), &sealed).expect("blob schreiben");
            (it.size, it.stored) = (data.len() as u64, sealed.len() as u64);
            it.mtime = now();
            st.save_index();
            text(200, "ok")
        }
        _ => text(404, "nf"),
    }
}

const PORT: u16 = 47831; // fester Port: gleicher Browser-Ursprung, Einstellungen bleiben erhalten

fn log(msg: &str) {
    let _ = writeln!(std::io::stdout(), "{msg}"); // ohne Konsole (Windows-GUI) still ignoriert
}

fn open_browser(port: u16) {
    let url = format!("http://127.0.0.1:{port}/");
    let _ = if cfg!(windows) {
        Command::new("cmd").args(["/c", "start", "", &url]).spawn()
    } else if cfg!(target_os = "macos") {
        Command::new("open").arg(&url).spawn()
    } else {
        Command::new("xdg-open").arg(&url).spawn()
    };
}

/// Fragt eine eventuell schon laufende Instanz auf `port` nach ihrem Tresor-Ordner.
fn probe(port: u16) -> Option<String> {
    use std::net::{SocketAddr, TcpStream};
    use std::time::Duration;
    let mut s = TcpStream::connect_timeout(
        &SocketAddr::from(([127, 0, 0, 1], port)),
        Duration::from_millis(500),
    )
    .ok()?;
    s.set_read_timeout(Some(Duration::from_millis(1500))).ok()?;
    write!(
        s,
        "GET /api/state HTTP/1.0\r\nHost: 127.0.0.1:{port}\r\n\r\n"
    )
    .ok()?;
    let mut buf = String::new();
    s.read_to_string(&mut buf).ok()?;
    let j: serde_json::Value = serde_json::from_str(buf.split("\r\n\r\n").nth(1)?).ok()?;
    j["dir"].as_str().map(String::from)
}

fn bw_cli(st: &St) -> bw::Cli {
    bw::find_cli(st.dir.parent())
}
fn bw_state_file(st: &St) -> PathBuf {
    st.dir.join("bw-state.enc")
}

/// Sichert den bw-Anmeldezustand verschlüsselt im Tresor (nur wenn "merken" aktiv, der Tresor entsperrt und bw angemeldet ist).
fn bw_state_save(st: &St) {
    let (true, Some(key), Some(tmp)) = (st.bw_remember, st.key.as_ref(), st.bw_tmp.as_ref()) else {
        return;
    };
    if !tmp.join("data.json").exists() {
        return;
    }
    // Nur sichern, wenn bw wirklich angemeldet ist: ein ausgeloggter Zustand darf eine gute Kopie nicht überschreiben
    let logged_in = bw::command(&bw_cli(st), tmp)
        .arg("status")
        .output()
        .ok()
        .and_then(|o| serde_json::from_slice::<serde_json::Value>(&o.stdout).ok())
        .and_then(|v| v["status"].as_str().map(|s| s != "unauthenticated"))
        .unwrap_or(false);
    if !logged_in {
        return;
    }
    if let Ok(bytes) = bw::pack_dir(tmp) {
        let sealed = seal(key, "bw-state", &pack("bw-state.json", &bytes));
        let _ = atomic_write(&bw_state_file(st), &sealed);
    }
}

fn bw_state_restore(st: &St, tmp: &std::path::Path) {
    let Some(key) = st.key.as_ref() else { return };
    let Ok(raw) = fs::read(bw_state_file(st)) else {
        return;
    };
    if let Some(bytes) = open(key, "bw-state", &raw).and_then(|p| unpack(&p)) {
        let _ = bw::unpack_dir(&bytes, tmp);
    }
}

/// Datenordner des mitgelieferten bw (Anmeldezustand, Tresor-Zwischenspeicher): ein Wegwerf-Ordner pro Sitzung im Temp-Verzeichnis,
/// damit auf dem Stick keine Zugangsdaten zurückbleiben. Wird atomar mit Rechten 0700 angelegt (sonst Abbruch, fail closed),
/// beim Beenden gelöscht und bei hartem Abbruch vom nächsten Start aufgeräumt (bw_cleanup_stale).
fn bw_data(st: &mut St) -> Result<PathBuf, String> {
    if st.bw_tmp.is_none() {
        let d = std::env::temp_dir().join(format!(
            "{BW_TMP_PREFIX}{}-{}",
            std::process::id(),
            rand_hex(8)
        ));
        #[cfg_attr(not(unix), allow(unused_mut))]
        let mut b = fs::DirBuilder::new();
        #[cfg(unix)]
        std::os::unix::fs::DirBuilderExt::mode(&mut b, 0o700);
        b.create(&d).map_err(|e| {
            format!("Der geschützte Arbeitsordner für bw konnte nicht angelegt werden: {e}")
        })?;
        st.bw_tmp = Some(d.clone());
        bw_state_restore(st, &d); // gemerkte Anmeldung (verschlüsselt im Tresor) wiederherstellen
    }
    st.bw_tmp
        .clone()
        .ok_or_else(|| "kein Arbeitsordner".to_string())
}

const BW_TMP_PREFIX: &str = "usbvault-bw-";

/// Löscht Arbeitsordner früherer, hart beendeter Sitzungen (Namen mit PID, deren Prozess nicht mehr läuft). Nur Linux (/proc).
fn bw_cleanup_stale() {
    if !cfg!(target_os = "linux") {
        return;
    }
    for e in fs::read_dir(std::env::temp_dir())
        .into_iter()
        .flatten()
        .flatten()
    {
        let name = e.file_name().to_string_lossy().into_owned();
        let Some(rest) = name.strip_prefix(BW_TMP_PREFIX) else {
            continue;
        };
        let Some(pid) = rest.split('-').next().and_then(|p| p.parse::<u32>().ok()) else {
            continue;
        };
        if pid != std::process::id() && !std::path::Path::new(&format!("/proc/{pid}")).exists() {
            let _ = fs::remove_dir_all(e.path());
        }
    }
}
/// Führt `bw login …` aus; liefert (Erfolg, erste Meldungszeile). Die übrige Ausgabe wird verworfen (sie kann einen Sitzungsschlüssel enthalten).
fn bw_login_run(
    c: &bw::Cli,
    data: &std::path::Path,
    args: &[&str],
    envs: &[(&str, &str)],
) -> Option<(bool, String)> {
    let mut cmd = bw::command(c, data);
    cmd.args(args).stdin(std::process::Stdio::null());
    for (k, v) in envs {
        cmd.env(k, v);
    }
    let o = cmd.output().ok()?;
    let all = format!(
        "{}{}",
        String::from_utf8_lossy(&o.stdout),
        String::from_utf8_lossy(&o.stderr)
    );
    let first = all
        .lines()
        .map(str::trim)
        .find(|l| !l.is_empty())
        .unwrap_or("")
        .chars()
        .take(200)
        .collect::<String>();
    Some((o.status.success(), first))
}

/// Setzt (falls angegeben) den Bitwarden-Server, z. B. https://vault.bitwarden.eu für EU-Konten.
fn bw_set_server(c: &bw::Cli, data: &std::path::Path, server: &str) -> Result<(), String> {
    if server.is_empty() {
        return Ok(());
    }
    if !bw::valid_server(server) {
        return Err("Ungültige Server-Adresse (https://… erforderlich)".into());
    }
    let _ = bw::command(c, data)
        .args(["config", "server", server])
        .output();
    Ok(())
}

fn bw_missing() -> String {
    "Bitwarden-CLI (bw) nicht gefunden. Lege die offizielle Datei bw (Windows: bw.exe) in den Ordner usbvault/tools/ neben dem Programm (Quelle: github.com/bitwarden/clients/releases, Release cli-v…) oder installiere es im System.".into()
}

/// Sperrt ein von uns entsperrtes bw serve wieder (best effort), damit kein offener Tresor zurückbleibt.
fn bw_relock(st: &mut St) {
    if let Some(p) = st.bw_unlocked.take() {
        let _ = bw::call(p, "POST", "/lock", None);
    }
}

fn serve() {
    bw_cleanup_stale();
    let dir = std::env::var("USBVAULT_DIR")
        .map(PathBuf::from)
        .unwrap_or_else(|_| {
            std::env::current_exe()
                .ok()
                .and_then(|p| p.parent().map(|d| d.join("vault")))
                .unwrap_or_else(|| "vault".into())
        });
    let server = match Server::http(("127.0.0.1", PORT)) {
        Ok(s) => s,
        Err(_) => {
            // Läuft derselbe Tresor schon? Dann nur das Browserfenster dorthin öffnen statt eine zweite Instanz zu starten.
            if peer::listener_trusted(PORT)
                && probe(PORT).as_deref() == Some(dir.display().to_string().as_str())
            {
                open_browser(PORT);
                return;
            }
            Server::http("127.0.0.1:0").expect("kein Port") // Port belegt (z. B. andere Kopie): eigener Zufallsport
        }
    };
    let port = server.server_addr().to_ip().unwrap().port();
    log(&format!(
        "usbvault läuft: http://127.0.0.1:{port}/\nTresor: {}",
        dir.display()
    ));
    open_browser(port);
    let bw_remember = dir.join("bw-state.enc").exists();
    let drive = drive::check(&dir);
    log(&format!(
        "Laufwerk: {} ({})",
        drive.kind,
        if drive.ok {
            "Tresor erlaubt"
        } else {
            "kein neuer Tresor möglich"
        }
    ));
    let mut st = St {
        dir,
        key: None,
        tokens: vec![],
        items: vec![],
        port,
        quit: false,
        drive,
        bw_child: None,
        bw_unlocked: None,
        bw_tmp: None,
        bw_login: None,
        bw_sso: None,
        bw_pw: None,
        bw_pw_done: None,
        bw_remember,
        lan: None,
        lan_tx: None,
        fails: (0, 0),
        lan_fails: Default::default(),
        lan_alerts: 0,
        lan_last_ip: None,
    };
    let (tx, rx) = mpsc::channel::<Job>();
    st.lan_tx = Some(tx.clone());
    let conns = Arc::new(AtomicUsize::new(0));
    std::thread::spawn(move || {
        for rq in server.incoming_requests() {
            let Some(conn) = ConnGuard::acquire(&conns, DEVICE_MAX_CONNS) else {
                let _ = rq.respond(text(503, "ausgelastet"));
                continue;
            };
            if tx
                .send(Job {
                    rq,
                    lan: false,
                    body: None,
                    _conn: Some(conn),
                })
                .is_err()
            {
                break;
            }
        }
    });
    for Job {
        mut rq, lan, body, ..
    } in rx
    {
        PREBODY.with(|p| *p.borrow_mut() = body);
        let r = handle(&mut st, &mut rq, lan);
        PREBODY.with(|p| *p.borrow_mut() = None);
        if lan {
            // Antwort in eigenem Thread: ein langsamer Empfänger darf die Hauptschleife nicht aufhalten
            std::thread::spawn(move || {
                let _ = rq.respond(r);
            });
        } else {
            let _ = rq.respond(r);
        }
        if st.quit {
            break;
        }
    }
    lan_disable(&mut st);
    bw_relock(&mut st);
    if let Some(mut p) = st.bw_pw.take() {
        p.kill();
    }
    if let Some(mut c) = st.bw_login.take() {
        let _ = c.kill();
        let _ = c.wait();
    }
    if let Some(mut c) = st.bw_child.take() {
        let _ = c.kill(); // selbst gestartetes bw serve nicht verwaist zurücklassen
        let _ = c.wait(); // erst warten, dann löschen (sonst hält bw den Ordner noch offen)
    }
    bw_state_save(&st); // nur wenn der Tresor noch entsperrt ist (sonst wurde schon beim Sperren gesichert)
    if let Some(d) = st.bw_tmp.take() {
        if fs::remove_dir_all(&d).is_err() {
            std::thread::sleep(std::time::Duration::from_millis(300));
            let _ = fs::remove_dir_all(&d); // zweiter Versuch; sonst räumt der nächste Start auf
        }
    }
}

fn main() {
    serve()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mk(dir: &PathBuf) -> St {
        St {
            dir: dir.clone(),
            key: None,
            tokens: vec![],
            items: vec![],
            port: 0,
            quit: false,
            drive: drive::Drive::allow_for_tests(),
            bw_child: None,
            bw_unlocked: None,
            bw_tmp: None,
            bw_login: None,
            bw_sso: None,
            bw_pw: None,
            bw_pw_done: None,
            bw_remember: false,
            lan: None,
            lan_tx: None,
            fails: (0, 0),
            lan_fails: Default::default(),
            lan_alerts: 0,
            lan_last_ip: None,
        }
    }
    fn tmp() -> PathBuf {
        std::env::temp_dir().join(format!("uv-test-{}", rand_hex(4)))
    }

    fn item(id: &str, secret: &str) -> Item {
        Item {
            id: id.into(),
            kind: "password".into(),
            name: id.into(),
            secret: secret.into(),
            ..Default::default()
        }
    }

    #[test]
    fn ufw_rules_cover_each_home_subnet_once() {
        let ips: Vec<std::net::Ipv4Addr> = ["192.168.178.49", "192.168.178.42", "10.0.5.7"]
            .iter()
            .map(|s| s.parse().unwrap())
            .collect();
        let r = ufw_rules(&ips, 47832);
        assert_eq!(r.len(), 2, "ein Eintrag je Teilnetz");
        assert_eq!(
            r[1].join(" "),
            "ufw allow from 192.168.178.0/24 to any port 47832 proto tcp"
        );
    }

    #[test]
    fn login_throttle_is_per_client_ip_and_separate_from_device() {
        let mut a = mk(&tmp());
        for _ in 0..4 {
            failed(&mut a, 1, Some("10.0.0.9"));
        }
        assert!(
            throttled(&a, 1, Some("10.0.0.9")).is_none(),
            "bis 4 Fehlversuche keine Sperre"
        );
        failed(&mut a, 1, Some("10.0.0.9"));
        let w = throttled(&a, 1, Some("10.0.0.9")).expect("ab dem 5. Fehlversuch gesperrt");
        assert!((1..=2).contains(&w));
        assert!(
            throttled(&a, 1, Some("10.0.0.8")).is_none(),
            "eine andere IP wird nicht mitgesperrt"
        );
        assert!(
            throttled(&a, 0, None).is_none(),
            "Gerät bleibt frei, wenn das Netzwerk geraten wird"
        );
        reset_fails(&mut a, 1, Some("10.0.0.9"));
        assert!(
            throttled(&a, 1, Some("10.0.0.9")).is_none(),
            "erfolgreiche Anmeldung hebt die Sperre auf"
        );
        for _ in 0..30 {
            failed(&mut a, 1, Some("10.0.0.9"));
        }
        assert!(
            throttled(&a, 1, Some("10.0.0.9")).unwrap() <= 1024,
            "Wartezeit ist begrenzt"
        );
    }

    #[test]
    fn device_throttle_is_separate_from_network() {
        let mut a = mk(&tmp());
        for _ in 0..5 {
            failed(&mut a, 0, None);
        }
        assert!(
            throttled(&a, 0, None).is_some(),
            "5 Fehlversuche am Gerät sperren"
        );
        assert!(
            throttled(&a, 1, Some("1.2.3.4")).is_none(),
            "Netzwerk bleibt frei"
        );
        reset_fails(&mut a, 0, None);
        assert!(throttled(&a, 0, None).is_none());
    }

    #[test]
    fn new_items_are_normalized_against_client_fields() {
        let mut it = item("client-id", "s");
        it.deleted = 999_999_999;
        it.mtime = 5;
        it.history = vec![Hist {
            ts: 1,
            secret: "leak".into(),
        }];
        let n = fresh_item(it, 1000);
        assert_ne!(n.id, "client-id", "id wird neu vergeben");
        assert_eq!((n.size, n.stored, n.ts), (0, 0, 1000));
        assert_eq!(
            (n.mtime, n.deleted, n.history.len()),
            (1000, 0, 0),
            "Papierkorb/Verlauf des Clients werden verworfen"
        );
    }

    #[test]
    fn backups_in_same_second_do_not_collide() {
        let root = tmp();
        let dir = root.join("vault");
        let mut a = mk(&dir);
        a.create("master-pw-1").unwrap();
        a.items.push(item("a", "p"));
        a.save_index();
        let (n1, _, _) = a.create_backup(1000).unwrap();
        let (n2, _, _) = a.create_backup(1000).unwrap();
        assert_ne!(
            n1, n2,
            "zwei Sicherungen in derselben Sekunde bleiben getrennt"
        );
        assert_eq!(valid_backup_name(&n1), Some(1000));
        assert_eq!(
            a.list_backups().len(),
            2,
            "beide Sicherungen sind vorhanden"
        );
        assert!(valid_backup_name("backup-1000-abcd") == Some(1000));
        assert!(valid_backup_name("backup-1000-").is_none(), "leeres Suffix");
        assert!(
            valid_backup_name("backup-1000-xYz!").is_none(),
            "kein Hex-Suffix"
        );
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn absurd_kdf_params_do_not_panic() {
        let dir = tmp();
        let mut a = mk(&dir);
        a.create("master-pw-1").unwrap();
        let mut h = a.header().unwrap();
        (h.m, h.t, h.p) = (u32::MAX, u32::MAX, u32::MAX);
        a.write_header(&h);
        assert!(
            !mk(&dir).unlock("master-pw-1"),
            "absurde m/t/p werden abgelehnt statt zu paniken"
        );
        assert!(kdf_params_ok(131_072, 3, 2) && !kdf_params_ok(u32::MAX, 3, 2));
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn html_csp_blocks_framing() {
        assert!(
            csp_for("text/html; charset=utf-8").contains("frame-ancestors 'none'"),
            "HTML-CSP verbietet Framing"
        );
        assert!(!csp_for("application/json").contains("frame-ancestors"));
    }

    #[test]
    fn device_connections_are_capped() {
        let c = Arc::new(AtomicUsize::new(0));
        let g1 = ConnGuard::acquire(&c, 2).unwrap();
        let g2 = ConnGuard::acquire(&c, 2).unwrap();
        assert!(
            ConnGuard::acquire(&c, 2).is_none(),
            "über dem Limit wird abgewiesen"
        );
        drop(g1);
        assert!(ConnGuard::acquire(&c, 2).is_some(), "Platz ist wieder frei");
        drop(g2);
    }

    #[test]
    fn history_tracks_secret_changes_and_is_capped() {
        let mut a = mk(&tmp());
        a.items.push(item("a", "p0"));
        for i in 1..=14u64 {
            let mut n = a.items[0].clone();
            n.secret = format!("p{i}");
            a.apply_update("a", n, 100 + i).unwrap();
        }
        let it = &a.items[0];
        assert_eq!(it.secret, "p14");
        assert_eq!(it.history.len(), HISTORY_MAX, "Verlauf ist begrenzt");
        assert_eq!(
            it.history.last().unwrap().secret,
            "p13",
            "neuester Eintrag zuletzt"
        );
        assert_eq!(it.history[0].secret, "p4", "älteste fallen weg");
        // gleiches Geheimnis, anderer Name: kein neuer Verlaufseintrag; leeres altes Geheimnis wird nicht gemerkt
        let mut n = it.clone();
        n.name = "neu".into();
        a.apply_update("a", n, 200).unwrap();
        assert_eq!(a.items[0].history.len(), HISTORY_MAX);
        assert_eq!(a.items[0].mtime, 200);
        a.items.push(item("leer", ""));
        let mut n = a.items[1].clone();
        n.secret = "x".into();
        a.apply_update("leer", n, 1).unwrap();
        assert!(a.items[1].history.is_empty());
        assert!(a.apply_update("gibts-nicht", item("x", ""), 1).is_none());
    }

    #[test]
    fn trash_restore_purge_and_blobs() {
        let dir = tmp();
        let mut a = mk(&dir);
        a.create("master-pw-1").unwrap();
        a.items.push(item("a", "p"));
        a.items.push(item("b", "p"));
        for id in ["a", "b"] {
            fs::write(dir.join(format!("{id}.bin")), b"x").unwrap();
        }
        assert!(a.delete("a", 1000), "erst Papierkorb");
        assert_eq!(a.items[0].deleted, 1000);
        assert!(
            dir.join("a.bin").exists(),
            "Blob bleibt bis zum endgültigen Löschen"
        );
        assert!(
            a.restore("a", 1100) && a.items[0].deleted == 0 && !a.restore("a", 1200),
            "wiederherstellen nur aus dem Papierkorb"
        );
        a.delete("a", 1300);
        assert!(
            a.delete("a", 1400) && a.items.len() == 1 && !dir.join("a.bin").exists(),
            "zweites Löschen = endgültig"
        );
        a.delete("b", 5000);
        assert_eq!(
            a.purge_old(5000 + TRASH_DAYS * 86400),
            0,
            "genau 30 Tage: noch behalten"
        );
        assert_eq!(a.purge_old(5000 + TRASH_DAYS * 86400 + 1), 1);
        assert!(a.items.is_empty() && !dir.join("b.bin").exists());
        a.items.push(item("c", "p"));
        a.delete("c", 1);
        assert_eq!(a.empty_trash(), 1);
        assert!(!a.delete("nix", 1));
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn recovery_key_rotation_invalidates_the_old_key() {
        let dir = tmp();
        let mut a = mk(&dir);
        let old = a.create("master-pw-1").unwrap();
        a.items.push(item("a", "geheim"));
        a.save_index();
        assert!(
            a.rotate_recovery("falsches-pw").is_none(),
            "Master-Passwort wird verlangt"
        );
        let new = a.rotate_recovery("master-pw-1").unwrap();
        assert_ne!(old, new);
        assert!(
            mk(&dir).unlock("master-pw-1"),
            "Passwort funktioniert weiter"
        );
        assert!(
            !mk(&dir).recover(&old, "irgendwas-123"),
            "alter Key ist ungültig"
        );
        let mut c = mk(&dir);
        assert!(
            c.recover(&new, "neues-pw-456") && c.items.len() == 1,
            "neuer Key öffnet den Tresor mit allen Daten"
        );
        let _ = fs::remove_dir_all(dir.parent().unwrap().join(dir.file_name().unwrap()));
    }

    #[test]
    fn backups_roundtrip_and_reject_path_tricks() {
        let root = tmp();
        let dir = root.join("vault");
        let mut a = mk(&dir);
        a.create("master-pw-1").unwrap();
        a.items.push(item("a", "p"));
        fs::write(dir.join("a.bin"), b"inhalt-a").unwrap();
        a.save_index();
        let (name, files, bytes) = a.create_backup(1000).unwrap();
        assert!(files >= 3 && bytes > 0 && valid_backup_name(&name) == Some(1000));
        // danach: Eintrag und Blob weg
        a.items.clear();
        a.save_index();
        fs::remove_file(dir.join("a.bin")).unwrap();
        a.restore_backup(&name, 2000).unwrap();
        assert_eq!(a.items.len(), 1);
        assert_eq!(fs::read(dir.join("a.bin")).unwrap(), b"inhalt-a");
        assert_eq!(
            a.list_backups().len(),
            2,
            "vor dem Zurückspielen wurde der alte Stand gesichert"
        );
        assert!(
            mk(&dir).unlock("master-pw-1"),
            "Passwort/Header bleiben unverändert"
        );
        // Header in Sicherungen folgt Passwort-/Recovery-Änderungen (kein Weiterleben alter Schlüssel-Hüllen)
        let newrec = a.rotate_recovery("master-pw-1").unwrap();
        assert!(a.change_password("master-pw-1", "zweites-pw-123"));
        let cur = fs::read(dir.join("vault.json")).unwrap();
        for b in a.list_backups() {
            let n = b["name"].as_str().unwrap();
            assert_eq!(
                fs::read(a.backups_dir().join(n).join("vault.json")).unwrap(),
                cur,
                "{n}"
            );
        }
        assert!(
            mk(&dir).unlock("zweites-pw-123")
                && !mk(&dir).unlock("master-pw-1")
                && !newrec.is_empty()
        );
        for bad in [
            "../vault",
            "backup-",
            "backup-1/../..",
            "backup-x",
            "andere",
        ] {
            assert!(
                valid_backup_name(bad).is_none()
                    && !a.delete_backup(bad)
                    && a.restore_backup(bad, 1).is_err(),
                "{bad}"
            );
        }
        assert!(a.delete_backup(&name) && a.list_backups().len() == 1);
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn stale_bw_dirs_are_cleaned_but_live_ones_stay() {
        if !cfg!(target_os = "linux") {
            return;
        }
        let t = std::env::temp_dir();
        let tag = rand_hex(4);
        let dead = t.join(format!("{BW_TMP_PREFIX}4194303-{tag}")); // PID existiert nicht
        let live = t.join(format!("{BW_TMP_PREFIX}1-{tag}")); // PID 1 läuft immer
        let own = t.join(format!("{BW_TMP_PREFIX}{}-{tag}", std::process::id()));
        let other = t.join(format!("andere-{tag}"));
        for d in [&dead, &live, &own, &other] {
            fs::create_dir_all(d).unwrap();
        }
        bw_cleanup_stale();
        assert!(!dead.exists(), "Ordner einer toten Sitzung wird gelöscht");
        assert!(
            live.exists() && own.exists() && other.exists(),
            "laufende Sitzungen und fremde Ordner bleiben"
        );
        for d in [&live, &own, &other] {
            let _ = fs::remove_dir_all(d);
        }
    }

    #[test]
    fn bw_data_dir_is_private_and_unique() {
        let mut a = mk(&tmp());
        let d = bw_data(&mut a).unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(
                fs::metadata(&d).unwrap().permissions().mode() & 0o777,
                0o700
            );
        }
        assert_eq!(bw_data(&mut a).unwrap(), d, "pro Sitzung derselbe Ordner");
        assert_ne!(bw_data(&mut mk(&tmp())).unwrap(), d);
        let _ = fs::remove_dir_all(d);
    }

    #[test]
    fn seal_roundtrip_and_tamper() {
        let k = kdf(b"pw", b"0123456789abcdef", KDF);
        let ct = seal(&k, "a", b"geheim");
        assert_eq!(open(&k, "a", &ct).unwrap(), b"geheim");
        assert!(open(&k, "b", &ct).is_none(), "falsche AAD");
        assert!(
            open(&kdf(b"x", b"0123456789abcdef", KDF), "a", &ct).is_none(),
            "falscher Key"
        );
        let mut bad = ct.clone();
        *bad.last_mut().unwrap() ^= 1;
        assert!(open(&k, "a", &bad).is_none(), "manipuliert");
    }

    #[test]
    fn pack_roundtrip_and_skip() {
        let text = vec![b'a'; 10_000];
        let p = pack("x.txt", &text);
        assert_eq!(p[0], 1);
        assert!(p.len() < 200);
        assert_eq!(unpack(&p).unwrap(), text);
        assert_eq!(pack("x.zip", &text)[0], 0, "zip wird nicht erneut gepackt");
        assert_eq!(unpack(&pack("x.zip", b"abc")).unwrap(), b"abc");
        assert!(unpack(&[7, 1, 2]).is_none());
    }

    #[test]
    fn create_unlock_change_recover() {
        let dir = tmp();
        let mut a = mk(&dir);
        let rec = a.create("master-pw-1").unwrap();
        a.items.push(Item {
            id: "1".into(),
            kind: "text".into(),
            name: "n".into(),
            ..Default::default()
        });
        a.save_index();

        let mut b = mk(&dir);
        assert!(!b.unlock("falsch"));
        assert!(b.unlock("master-pw-1"));
        assert_eq!(b.items.len(), 1);

        // Passwort ändern: altes muss stimmen, neues wirkt, Daten bleiben
        assert!(!b.change_password("falsch", "neues-pw-123"));
        assert!(!b.change_password("master-pw-1", "kurz"));
        assert!(b.change_password("master-pw-1", "neues-pw-123"));
        let mut c = mk(&dir);
        assert!(!c.unlock("master-pw-1"));
        assert!(c.unlock("neues-pw-123"));
        assert_eq!(c.items.len(), 1);

        // Recovery-Key (auch mit Bindestrichen) setzt ein neues Passwort
        let grouped = rec
            .as_bytes()
            .chunks(8)
            .map(|c| std::str::from_utf8(c).unwrap())
            .collect::<Vec<_>>()
            .join("-");
        let mut d = mk(&dir);
        assert!(!d.recover("00", "egal-egal-1"));
        assert!(d.recover(&grouped, "dritt-pw-456"));
        let mut e = mk(&dir);
        assert!(e.unlock("dritt-pw-456"));
        assert_eq!(e.items.len(), 1);
        let _ = fs::remove_dir_all(dir);
    }
}
