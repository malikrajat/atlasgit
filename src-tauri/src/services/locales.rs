//! Extensible locale storage for atlasgit.
//!
//! Built-in languages (English, German, French) live in the renderer. Additional languages are
//! plain JSON files in `<dataDir>/locales/<code>.json`:
//! `{ "code": "es", "name": "Español", "translations": { "File": "Archivo", ... } }`
//! Users can import files from Preferences or simply drop them into the folder.

use serde_json::{json, Map, Value};
use std::fs;
use std::path::{Path, PathBuf};

fn locales_dir(data_dir: &str) -> PathBuf {
    Path::new(data_dir).join("locales")
}

fn valid_code(code: &str) -> bool {
    let c = code.trim();
    !c.is_empty()
        && c.len() <= 24
        && c.chars()
            .all(|ch| ch.is_ascii_alphanumeric() || ch == '-' || ch == '_')
}

fn parse_locale_file(path: &Path, fallback_code: &str) -> Option<Value> {
    let raw = fs::read_to_string(path).ok()?;
    let parsed: Value = serde_json::from_str(&raw).ok()?;
    let obj = parsed.as_object()?;
    let code = obj
        .get("code")
        .and_then(|v| v.as_str())
        .map(|s| s.trim())
        .filter(|s| valid_code(s))
        .unwrap_or(fallback_code)
        .to_string();
    if !valid_code(&code) {
        return None;
    }
    let name = obj
        .get("name")
        .and_then(|v| v.as_str())
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .unwrap_or(&code)
        .to_string();
    let translations_val = obj
        .get("translations")
        .or_else(|| obj.get("strings"))
        .unwrap_or(&Value::Null);
    let tmap = translations_val.as_object()?;
    let mut translations = Map::new();
    for (k, v) in tmap {
        if let Some(s) = v.as_str() {
            translations.insert(k.clone(), json!(s));
        }
    }
    Some(json!({
        "code": code,
        "name": name,
        "translations": Value::Object(translations),
        "custom": true,
        "fileName": path.file_name().and_then(|n| n.to_str()).unwrap_or("")
    }))
}

pub fn list_locales(data_dir: &str) -> Vec<Value> {
    let dir = locales_dir(data_dir);
    let mut out: Vec<Value> = Vec::new();
    let Ok(rd) = fs::read_dir(&dir) else {
        return out;
    };
    for entry in rd.flatten() {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let Some(ext) = path.extension().and_then(|e| e.to_str()) else {
            continue;
        };
        if !ext.eq_ignore_ascii_case("json") {
            continue;
        }
        let fallback = path
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("custom")
            .to_string();
        if let Some(loc) = parse_locale_file(&path, &fallback) {
            out.push(loc);
        }
    }
    out.sort_by(|a, b| {
        a["name"]
            .as_str()
            .unwrap_or("")
            .to_lowercase()
            .cmp(&b["name"].as_str().unwrap_or("").to_lowercase())
    });
    out
}

pub fn save_locale(data_dir: &str, args: &Value) -> Result<Vec<Value>, String> {
    let code = args["code"].as_str().unwrap_or("").trim().to_string();
    if !valid_code(&code) {
        return Err("Language code must contain only letters, numbers, hyphens or underscores (for example \"es\", \"pt-BR\", \"hi\").".into());
    }
    let name = args["name"].as_str().unwrap_or("").trim().to_string();
    if name.is_empty() || name.len() > 80 {
        return Err("Language name is required (max 80 characters).".into());
    }
    let Some(src) = args["translations"].as_object() else {
        return Err("translation object is required.".into());
    };
    let mut translations = Map::new();
    for (k, v) in src {
        if k.len() > 500 {
            continue;
        }
        if let Some(s) = v.as_str() {
            translations.insert(k.clone(), json!(s));
        }
    }
    if translations.is_empty() {
        return Err("The language file does not contain any translations.".into());
    }
    let dir = locales_dir(data_dir);
    fs::create_dir_all(&dir).map_err(|e| format!("Could not create locales folder: {e}"))?;
    let path = dir.join(format!("{code}.json"));
    let payload = json!({
        "code": code,
        "name": name,
        "translations": Value::Object(translations),
        "format": "atlasgit-locale-v1"
    });
    fs::write(
        &path,
        serde_json::to_string_pretty(&payload).unwrap_or_default(),
    )
    .map_err(|e| format!("Could not write locale file: {e}"))?;
    Ok(list_locales(data_dir))
}

pub fn remove_locale(data_dir: &str, code: &str) -> Result<Vec<Value>, String> {
    if !valid_code(code) {
        return Err("Invalid language code.".into());
    }
    let path = locales_dir(data_dir).join(format!("{}.json", code.trim()));
    if path.exists() {
        fs::remove_file(&path).map_err(|e| format!("Could not remove locale file: {e}"))?;
    }
    Ok(list_locales(data_dir))
}

pub fn import_locale(data_dir: &str) -> Result<Value, String> {
    let picked = rfd::FileDialog::new()
        .set_title("Import atlasgit language file")
        .add_filter("Language JSON", &["json"])
        .pick_file();
    let Some(path) = picked else {
        return Ok(json!({ "cancelled": true }));
    };
    let raw =
        fs::read_to_string(&path).map_err(|e| format!("Could not read language file: {e}"))?;
    let parsed: Value = serde_json::from_str(&raw).map_err(|e| format!("Invalid JSON: {e}"))?;
    if !parsed
        .get("translations")
        .map(|v| v.is_object())
        .unwrap_or(false)
        && !parsed
            .get("strings")
            .map(|v| v.is_object())
            .unwrap_or(false)
    {
        return Err(r#"A language file needs { "code": "es", "name": "Español", "translations": { "File": "Archivo" } }."#.into());
    }
    let fallback = path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("custom")
        .to_string();
    let loc = parse_locale_file(&path, &fallback)
        .ok_or_else(|| "The language file could not be parsed.".to_string())?;
    let list = save_locale(
        data_dir,
        &json!({
            "code": loc["code"], "name": loc["name"], "translations": loc["translations"]
        }),
    )?;
    Ok(json!({ "cancelled": false, "locale": loc, "locales": list }))
}

pub fn export_locale(args: &Value) -> Result<Value, String> {
    let code = args["code"].as_str().unwrap_or("language").trim();
    let default_name = format!(
        "atlasgit-locale-{}.json",
        if valid_code(code) { code } else { "language" }
    );
    let picked = rfd::FileDialog::new()
        .set_title("Export atlasgit language file")
        .set_file_name(&default_name)
        .add_filter("Language JSON", &["json"])
        .save_file();
    let Some(path) = picked else {
        return Ok(json!({ "cancelled": true }));
    };
    let payload = json!({
        "format": "atlasgit-locale-v1",
        "code": args["code"].as_str().unwrap_or("en"),
        "name": args["name"].as_str().unwrap_or("English"),
        "translations": args["translations"].clone()
    });
    fs::write(
        &path,
        serde_json::to_string_pretty(&payload).unwrap_or_default(),
    )
    .map_err(|e| format!("Could not write language file: {e}"))?;
    Ok(json!({ "cancelled": false, "path": path.to_string_lossy() }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn custom_locales_are_saved_listed_and_removed() {
        let dir =
            std::env::temp_dir().join(format!("atlasgit-locales-{}", crate::defaults::new_id("")));
        let root = dir.to_string_lossy().to_string();
        let list = save_locale(
            &root,
            &json!({
                "code": "es",
                "name": "Español",
                "translations": { "File": "Archivo", "Save": "Guardar", "bad": 5 }
            }),
        )
        .unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0]["code"], "es");
        assert_eq!(list[0]["name"], "Español");
        assert_eq!(list[0]["translations"]["File"], "Archivo");
        assert!(list[0]["translations"].get("bad").is_none());
        assert!(dir.join("locales").join("es.json").exists());

        assert!(save_locale(
            &root,
            &json!({ "code": "bad code!", "name": "Bad", "translations": { "File": "x" } })
        )
        .is_err());
        assert!(save_locale(
            &root,
            &json!({ "code": "xx", "name": "Empty", "translations": {} })
        )
        .is_err());
        assert!(save_locale(
            &root,
            &json!({ "code": "xx", "name": "", "translations": { "File": "x" } })
        )
        .is_err());

        let after_remove = remove_locale(&root, "es").unwrap();
        assert!(after_remove.is_empty());
        assert!(!dir.join("locales").join("es.json").exists());
        let _ = fs::remove_dir_all(&dir);
    }
}
