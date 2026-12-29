use crate::store::Store;
use std::sync::{Arc, Mutex};

pub struct Vault {
    store: Arc<Mutex<Store>>,
    #[cfg(not(windows))]
    key: Mutex<Option<[u8; 32]>>,
}

impl Vault {
    pub fn new(store: Arc<Mutex<Store>>) -> Self {
        Vault {
            store,
            #[cfg(not(windows))]
            key: Mutex::new(None),
        }
    }

    #[cfg(windows)]
    fn seal(&self, plain: &[u8]) -> Result<Vec<u8>, String> {
        dpapi_encrypt(plain)
    }

    #[cfg(windows)]
    fn open(&self, cipher: &[u8]) -> Result<Vec<u8>, String> {
        dpapi_decrypt(cipher)
    }

    #[cfg(not(windows))]
    fn seal(&self, plain: &[u8]) -> Result<Vec<u8>, String> {
        self.seal_portable(plain)
    }

    #[cfg(not(windows))]
    fn open(&self, cipher: &[u8]) -> Result<Vec<u8>, String> {
        self.open_portable(cipher)
    }

    fn encrypt(&self, plain: &str) -> Result<Vec<u8>, String> {
        self.seal(plain.as_bytes())
    }
    fn decrypt(&self, cipher: &[u8]) -> Result<String, String> {
        let bytes = self.open(cipher)?;
        String::from_utf8(bytes).map_err(|e| format!("Stored credential is not valid UTF-8: {e}"))
    }

    pub fn set(&self, id: &str, secret: &str, hint: &str) -> Result<(), String> {
        let cipher = self.encrypt(secret)?;
        let st = self.store.lock().unwrap();
        st.set_credential(id, &cipher, hint)
    }

    pub fn get(&self, id: &str) -> Result<Option<String>, String> {
        let stored = {
            let st = self.store.lock().unwrap();
            st.get_credential(id)?
        };
        match stored {
            Some((cipher, _hint)) => Ok(Some(self.decrypt(&cipher)?)),
            None => Ok(None),
        }
    }

    pub fn hint(&self, id: &str) -> Option<String> {
        let st = self.store.lock().unwrap();
        st.get_credential(id).ok().flatten().map(|(_, hint)| hint)
    }

    pub fn has(&self, id: &str) -> bool {
        let st = self.store.lock().unwrap();
        st.get_credential(id).ok().flatten().is_some()
    }

    pub fn delete(&self, id: &str) {
        let st = self.store.lock().unwrap();
        let _ = st.delete_credential(id);
    }
}

#[cfg(windows)]
fn dpapi_encrypt(data: &[u8]) -> Result<Vec<u8>, String> {
    use windows_sys::Win32::Foundation::LocalFree;
    use windows_sys::Win32::Security::Cryptography::{CryptProtectData, CRYPT_INTEGER_BLOB};
    let input = CRYPT_INTEGER_BLOB {
        cbData: data.len() as u32,
        pbData: data.as_ptr() as *mut u8,
    };
    let mut output = CRYPT_INTEGER_BLOB {
        cbData: 0,
        pbData: std::ptr::null_mut(),
    };
    let ok = unsafe {
        CryptProtectData(
            &input,
            std::ptr::null(),
            std::ptr::null(),
            std::ptr::null_mut(),
            std::ptr::null(),
            1, // CRYPTPROTECT_UI_FORBIDDEN
            &mut output,
        )
    };
    if ok == 0 {
        return Err(format!(
            "Windows DPAPI encryption failed: {}",
            std::io::Error::last_os_error()
        ));
    }
    let slice = unsafe { std::slice::from_raw_parts(output.pbData, output.cbData as usize) };
    let out = slice.to_vec();
    unsafe {
        LocalFree(output.pbData as *mut core::ffi::c_void);
    }
    Ok(out)
}

#[cfg(windows)]
fn dpapi_decrypt(data: &[u8]) -> Result<Vec<u8>, String> {
    use windows_sys::Win32::Foundation::LocalFree;
    use windows_sys::Win32::Security::Cryptography::{CryptUnprotectData, CRYPT_INTEGER_BLOB};
    let input = CRYPT_INTEGER_BLOB {
        cbData: data.len() as u32,
        pbData: data.as_ptr() as *mut u8,
    };
    let mut output = CRYPT_INTEGER_BLOB {
        cbData: 0,
        pbData: std::ptr::null_mut(),
    };
    let ok = unsafe {
        CryptUnprotectData(
            &input,
            std::ptr::null_mut(),
            std::ptr::null(),
            std::ptr::null_mut(),
            std::ptr::null(),
            1,
            &mut output,
        )
    };
    if ok == 0 {
        return Err(format!(
            "Windows DPAPI decryption failed: {}",
            std::io::Error::last_os_error()
        ));
    }
    let slice = unsafe { std::slice::from_raw_parts(output.pbData, output.cbData as usize) };
    let out = slice.to_vec();
    unsafe {
        LocalFree(output.pbData as *mut core::ffi::c_void);
    }
    Ok(out)
}

// ---------------------------------------------------------------------------
// Portable authenticated encryption for macOS / Linux builds.
//
// Windows builds use per-user DPAPI. On other platforms secrets are sealed with
// XChaCha20-Poly1305 using a random 256-bit key stored next to the database in a
// user-only (0600) key file. Unlike the previous base64-only fallback, database
// copies or backups no longer expose stored tokens/API keys without that key.
// ---------------------------------------------------------------------------

#[cfg(not(windows))]
const PORTABLE_PREFIX: &[u8; 4] = b"ATL1";
#[cfg(not(windows))]
const NONCE_LEN: usize = 24;
#[cfg(not(windows))]
const KEY_FILE: &str = "vault.key";

#[cfg(not(windows))]
impl Vault {
    fn key(&self) -> Result<[u8; 32], String> {
        let mut guard = self
            .key
            .lock()
            .map_err(|_| "Vault key state is unavailable.".to_string())?;
        if let Some(k) = *guard {
            return Ok(k);
        }
        let store_path = {
            let st = self.store.lock().unwrap();
            st.path.clone()
        };
        let key = if store_path == ":memory:" || store_path.is_empty() {
            let mut k = [0u8; 32];
            getrandom::fill(&mut k).map_err(|e| format!("Could not generate vault key: {e}"))?;
            k
        } else {
            load_or_create_key_file(&store_path)?
        };
        *guard = Some(key);
        Ok(key)
    }

    fn seal_portable(&self, plain: &[u8]) -> Result<Vec<u8>, String> {
        use chacha20poly1305::aead::{Aead, KeyInit};
        use chacha20poly1305::{XChaCha20Poly1305, XNonce};
        let key = self.key()?;
        let cipher = XChaCha20Poly1305::new_from_slice(&key)
            .map_err(|_| "Invalid vault key.".to_string())?;
        let mut nonce = [0u8; NONCE_LEN];
        getrandom::fill(&mut nonce)
            .map_err(|e| format!("Could not generate encryption nonce: {e}"))?;
        let sealed = cipher
            .encrypt(XNonce::from_slice(&nonce), plain)
            .map_err(|_| "Could not encrypt credential.".to_string())?;
        let mut out = Vec::with_capacity(PORTABLE_PREFIX.len() + NONCE_LEN + sealed.len());
        out.extend_from_slice(PORTABLE_PREFIX);
        out.extend_from_slice(&nonce);
        out.extend_from_slice(&sealed);
        Ok(out)
    }

    fn open_portable(&self, data: &[u8]) -> Result<Vec<u8>, String> {
        use base64::Engine;
        use chacha20poly1305::aead::{Aead, KeyInit};
        use chacha20poly1305::{XChaCha20Poly1305, XNonce};
        // Legacy migration: earlier non-Windows development builds stored base64 only.
        // Reading it is supported so existing installs do not lose credentials; the next
        // write re-seals the value with authenticated encryption.
        if !data.starts_with(PORTABLE_PREFIX) {
            let s = std::str::from_utf8(data)
                .map_err(|_| "Stored credential is corrupted.".to_string())?;
            return base64::engine::general_purpose::STANDARD
                .decode(s.trim())
                .map_err(|e| format!("Credential decode failed: {e}"));
        }
        if data.len() < PORTABLE_PREFIX.len() + NONCE_LEN + 16 {
            return Err("Stored credential is truncated or corrupted.".into());
        }
        let key = self.key()?;
        let cipher = XChaCha20Poly1305::new_from_slice(&key)
            .map_err(|_| "Invalid vault key.".to_string())?;
        let nonce_start = PORTABLE_PREFIX.len();
        let nonce = XNonce::from_slice(&data[nonce_start..nonce_start + NONCE_LEN]);
        cipher
            .decrypt(nonce, &data[nonce_start + NONCE_LEN..])
            .map_err(|_| "Stored credential could not be decrypted (it was modified or the vault key does not match).".to_string())
    }
}

#[cfg(not(windows))]
fn load_or_create_key_file(db_path: &str) -> Result<[u8; 32], String> {
    use std::io::{Read, Write};
    let db = std::path::Path::new(db_path);
    let Some(parent) = db.parent() else {
        return Err(
            "Could not determine the application data folder for credential storage.".into(),
        );
    };
    std::fs::create_dir_all(parent).map_err(|e| format!("Could not create data folder: {e}"))?;
    let key_path = parent.join(KEY_FILE);
    match std::fs::File::open(&key_path) {
        Ok(mut f) => {
            let mut buf = Vec::new();
            f.read_to_end(&mut buf)
                .map_err(|e| format!("Could not read vault key: {e}"))?;
            if buf.len() != 32 {
                return Err("Vault key file is invalid (expected 32 bytes).".into());
            }
            let mut key = [0u8; 32];
            key.copy_from_slice(&buf);
            Ok(key)
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            let mut key = [0u8; 32];
            getrandom::fill(&mut key).map_err(|e| format!("Could not generate vault key: {e}"))?;
            let mut opts = std::fs::OpenOptions::new();
            opts.write(true).create_new(true);
            #[cfg(unix)]
            {
                use std::os::unix::fs::OpenOptionsExt;
                opts.mode(0o600);
            }
            match opts.open(&key_path) {
                Ok(mut f) => {
                    f.write_all(&key)
                        .map_err(|e| format!("Could not write vault key: {e}"))?;
                    f.sync_all().ok();
                    Ok(key)
                }
                Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {
                    // Another process created the key first; read it.
                    let mut buf = Vec::new();
                    std::fs::File::open(&key_path)
                        .and_then(|mut f| f.read_to_end(&mut buf))
                        .map_err(|e| format!("Could not read vault key: {e}"))?;
                    if buf.len() != 32 {
                        return Err("Vault key file is invalid (expected 32 bytes).".into());
                    }
                    let mut key = [0u8; 32];
                    key.copy_from_slice(&buf);
                    Ok(key)
                }
                Err(e) => Err(format!("Could not create vault key: {e}")),
            }
        }
        Err(e) => Err(format!("Could not open vault key: {e}")),
    }
}

#[cfg(all(test, not(windows)))]
mod tests {
    use super::*;

    #[test]
    fn portable_seal_roundtrip_and_tamper_detection() {
        let dir = std::env::temp_dir().join(format!(
            "atlasgit-vault-test-{}",
            crate::defaults::new_id("")
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let db = dir.join("atlasgit.db").to_string_lossy().to_string();
        let store = Arc::new(Mutex::new(Store::open(&db).unwrap()));
        let vault = Vault::new(store);
        vault.set("k", "super-secret-token", "hint").unwrap();
        assert_eq!(
            vault.get("k").unwrap().as_deref(),
            Some("super-secret-token")
        );
        let (cipher, _) = {
            vault
                .store
                .lock()
                .unwrap()
                .get_credential("k")
                .unwrap()
                .unwrap()
        };
        assert!(cipher.starts_with(PORTABLE_PREFIX));
        let mut tampered = cipher.clone();
        let last = tampered.len() - 1;
        tampered[last] ^= 1;
        assert!(vault.open_portable(&tampered).is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
