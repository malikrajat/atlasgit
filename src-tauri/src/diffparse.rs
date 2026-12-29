use serde::{Deserialize, Serialize};

fn strip_cr(s: &str) -> &str {
    s.strip_suffix('\r').unwrap_or(s)
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiffLine {
    pub kind: String,
    pub content: String,
    pub old_line: Option<i64>,
    pub new_line: Option<i64>,
    pub hunk_index: usize,
    pub line_index: usize,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiffHunk {
    pub index: usize,
    pub header: String,
    pub old_start: i64,
    pub old_lines: i64,
    pub new_start: i64,
    pub new_lines: i64,
    #[serde(default)]
    pub section: String,
    pub lines: Vec<DiffLine>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileDiff {
    pub old_path: String,
    pub new_path: String,
    pub path: String,
    pub status: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub old_mode: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub new_mode: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub similarity: Option<i64>,
    pub is_binary: bool,
    pub raw_headers: Vec<String>,
    pub hunks: Vec<DiffHunk>,
    pub additions: i64,
    pub deletions: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub old_content: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub new_content: Option<String>,
}

/// Decode a C-style quoted Git path (e.g. `"b/caf\303\251.txt"`).
pub fn unquote_git_path(input: &str) -> String {
    let s = strip_cr(input.trim());
    if !(s.starts_with('"') && s.ends_with('"') && s.len() >= 2) {
        return s.to_string();
    }
    let body = &s[1..s.len() - 1];
    let bytes = body.as_bytes();
    let mut out: Vec<u8> = Vec::new();
    let mut i = 0usize;
    while i < bytes.len() {
        if bytes[i] != b'\\' {
            // Copy one UTF-8 character.
            let ch = body[i..].chars().next().unwrap();
            let mut buf = [0u8; 4];
            out.extend_from_slice(ch.encode_utf8(&mut buf).as_bytes());
            i += ch.len_utf8();
            continue;
        }
        i += 1;
        if i >= bytes.len() {
            break;
        }
        let next = bytes[i] as char;
        if ('0'..='7').contains(&next) {
            let end = (i + 3).min(bytes.len());
            let oct = &body[i..end];
            if let Ok(v) = u8::from_str_radix(oct, 8) {
                out.push(v);
                i += oct.len();
            } else {
                out.push(next as u8);
                i += 1;
            }
        } else {
            let mapped = match next {
                'n' => 10u8,
                't' => 9,
                'r' => 13,
                'b' => 8,
                'f' => 12,
                'v' => 11,
                'a' => 7,
                '\\' => 92,
                '"' => 34,
                other => other as u8,
            };
            out.push(mapped);
            i += 1;
        }
    }
    String::from_utf8_lossy(&out).to_string()
}

fn strip_prefix_path(path: &str, prefix: &str) -> String {
    let p = unquote_git_path(path);
    if let Some(rest) = p.strip_prefix(prefix) {
        rest.to_string()
    } else {
        p
    }
}

fn path_from_header(raw: &str, prefix: &str) -> Option<String> {
    let rest = raw.get(4..).unwrap_or("").trim();
    if rest.is_empty() || rest == "/dev/null" {
        return None;
    }
    Some(strip_prefix_path(rest, prefix))
}

fn parse_hunk_header(line: &str) -> Option<(i64, i64, i64, i64, String)> {
    let line = strip_cr(line);
    let rest = line.strip_prefix("@@ -")?;
    let (old_part, rest) = rest.split_once(' ')?;
    let rest = rest.strip_prefix('+')?;
    let (new_part, tail) = rest.split_once(" @@")?;
    let parse_range = |s: &str| -> Option<(i64, i64)> {
        if let Some((a, b)) = s.split_once(',') {
            Some((a.parse().ok()?, b.parse().ok()?))
        } else {
            Some((s.parse().ok()?, 1))
        }
    };
    let (old_start, old_lines) = parse_range(old_part)?;
    let (new_start, new_lines) = parse_range(new_part)?;
    Some((
        old_start,
        old_lines,
        new_start,
        new_lines,
        tail.trim().to_string(),
    ))
}

pub fn parse_hunk_header_public(line: &str) -> Option<(i64, i64, i64, i64, String)> {
    parse_hunk_header(line)
}

/// Parse `git diff` unified output (multiple files) into structured diffs.
pub fn parse_unified_diff(diff_text: &str) -> Vec<FileDiff> {
    let mut files: Vec<FileDiff> = Vec::new();
    if diff_text.is_empty() {
        return files;
    }
    let mut lines: Vec<&str> = diff_text.split('\n').collect();
    if lines.last() == Some(&"") {
        lines.pop();
    }

    let mut current: Option<FileDiff> = None;
    let mut hunk: Option<DiffHunk> = None;
    let mut in_hunks = false;
    let mut old_line: i64 = 0;
    let mut new_line: i64 = 0;
    let mut diff_git_old = String::new();
    let mut diff_git_new = String::new();
    let mut rename_from = String::new();
    let mut rename_to = String::new();
    let mut copy_from = String::new();
    let mut copy_to = String::new();

    #[allow(clippy::too_many_arguments)] // Parser accumulator state threaded through the line scanner.
    fn finish(
        current: &mut Option<FileDiff>,
        files: &mut Vec<FileDiff>,
        hunk: &mut Option<DiffHunk>,
        in_hunks: &mut bool,
        diff_git_old: &mut String,
        diff_git_new: &mut String,
        rename_from: &mut String,
        rename_to: &mut String,
        copy_from: &mut String,
        copy_to: &mut String,
    ) {
        let Some(mut cur) = current.take() else {
            *hunk = None;
            *in_hunks = false;
            return;
        };
        if cur.old_path.is_empty() && cur.new_path.is_empty() {
            cur.old_path = diff_git_old.clone();
            cur.new_path = diff_git_new.clone();
        }
        if cur.old_path == cur.new_path {
            cur.path = cur.new_path.clone();
        } else {
            cur.path = if !cur.new_path.is_empty() {
                cur.new_path.clone()
            } else {
                cur.old_path.clone()
            };
        }
        if cur.is_binary {
            cur.status = "binary".into();
        } else if cur.status == "modified" && cur.old_path.is_empty() && !cur.new_path.is_empty() {
            cur.status = "added".into();
        } else if cur.status == "modified" && cur.new_path.is_empty() && !cur.old_path.is_empty() {
            cur.status = "deleted".into();
        }
        if cur.old_path.is_empty() {
            cur.old_path = cur.path.clone();
        }
        if cur.new_path.is_empty() {
            cur.new_path = cur.path.clone();
        }
        if cur.status == "renamed" && cur.path.is_empty() {
            cur.path = if !cur.new_path.is_empty() {
                cur.new_path.clone()
            } else if !rename_to.is_empty() {
                rename_to.clone()
            } else {
                cur.old_path.clone()
            };
        }
        files.push(cur);
        *hunk = None;
        *in_hunks = false;
        diff_git_old.clear();
        diff_git_new.clear();
        rename_from.clear();
        rename_to.clear();
        copy_from.clear();
        copy_to.clear();
    }

    #[allow(clippy::too_many_arguments)] // Parser accumulator state threaded through the line scanner.
    fn start_new(
        first_line: &str,
        current: &mut Option<FileDiff>,
        files: &mut Vec<FileDiff>,
        hunk: &mut Option<DiffHunk>,
        in_hunks: &mut bool,
        diff_git_old: &mut String,
        diff_git_new: &mut String,
        rename_from: &mut String,
        rename_to: &mut String,
        copy_from: &mut String,
        copy_to: &mut String,
    ) {
        finish(
            current,
            files,
            hunk,
            in_hunks,
            diff_git_old,
            diff_git_new,
            rename_from,
            rename_to,
            copy_from,
            copy_to,
        );
        let line = strip_cr(first_line);
        let mut old_p = String::new();
        let mut new_p = String::new();
        if let Some(body) = line.strip_prefix("diff --git ") {
            // Split respecting quoted paths, else prefer the " b/" separator.
            let parts = split_diff_git_paths(body);
            if let Some((a, b)) = parts {
                old_p = strip_prefix_path(&a, "a/");
                new_p = strip_prefix_path(&b, "b/");
            } else if let Some(mid) = body.find(" b/") {
                if mid > 0 {
                    old_p = strip_prefix_path(&body[..mid], "a/");
                    new_p = strip_prefix_path(&body[mid + 1..], "b/");
                }
            }
        }
        *diff_git_old = old_p;
        *diff_git_new = new_p;
        *current = Some(FileDiff {
            old_path: String::new(),
            new_path: String::new(),
            path: String::new(),
            status: "modified".into(),
            old_mode: None,
            new_mode: None,
            similarity: None,
            is_binary: false,
            raw_headers: vec![first_line.to_string()],
            hunks: Vec::new(),
            additions: 0,
            deletions: 0,
            old_content: None,
            new_content: None,
        });
    }

    // A tiny helper splitting `old new` where parts can be quoted C-style paths.
    fn split_diff_git_paths(body: &str) -> Option<(String, String)> {
        let token = |s: &str| -> Option<(String, usize)> {
            let mut chars = s.char_indices();
            let first = chars.next()?.1;
            if first == '"' {
                let mut escaped = false;
                for (idx, ch) in s[1..].char_indices() {
                    let abs = 1 + idx;
                    if escaped {
                        escaped = false;
                    } else if ch == '\\' {
                        escaped = true;
                    } else if ch == '"' {
                        return Some((s[..=abs].to_string(), abs + 1));
                    }
                }
                None
            } else {
                let end = s.find(char::is_whitespace).unwrap_or(s.len());
                Some((s[..end].to_string(), end))
            }
        };
        let (a, la) = token(body)?;
        if !body[la..].starts_with(' ') {
            return None;
        }
        let rest = &body[la + 1..];
        let (b, lb) = token(rest)?;
        if lb != rest.len() {
            return None;
        }
        Some((a, b))
    }

    for raw_line in lines {
        if raw_line.starts_with("diff --git ") {
            start_new(
                raw_line,
                &mut current,
                &mut files,
                &mut hunk,
                &mut in_hunks,
                &mut diff_git_old,
                &mut diff_git_new,
                &mut rename_from,
                &mut rename_to,
                &mut copy_from,
                &mut copy_to,
            );
            continue;
        }
        if current.is_none() {
            continue;
        }
        let line = strip_cr(raw_line);

        if !in_hunks {
            if line.starts_with("@@") {
                if let Some((os, ol, ns, nl, section)) = parse_hunk_header(line) {
                    in_hunks = true;
                    old_line = os;
                    new_line = ns;
                    let cur = current.as_mut().unwrap();
                    let idx = cur.hunks.len();
                    hunk = Some(DiffHunk {
                        index: idx,
                        header: line.to_string(),
                        old_start: os,
                        old_lines: ol,
                        new_start: ns,
                        new_lines: nl,
                        section,
                        lines: Vec::new(),
                    });
                    cur.hunks.push(hunk.clone().unwrap());
                }
                continue;
            }
            let cur = current.as_mut().unwrap();
            cur.raw_headers.push(raw_line.to_string());
            if let Some(v) = line.strip_prefix("new file mode ") {
                cur.status = "added".into();
                cur.new_mode = Some(v.trim().to_string());
            } else if let Some(v) = line.strip_prefix("deleted file mode ") {
                cur.status = "deleted".into();
                cur.old_mode = Some(v.trim().to_string());
            } else if let Some(v) = line.strip_prefix("old mode ") {
                cur.old_mode = Some(v.trim().to_string());
                if cur.status == "modified" {
                    cur.status = "mode".into();
                }
            } else if let Some(v) = line.strip_prefix("new mode ") {
                cur.new_mode = Some(v.trim().to_string());
                if cur.status == "modified" {
                    cur.status = "mode".into();
                }
            } else if let Some(v) = line.strip_prefix("similarity index ") {
                cur.similarity = v.trim().parse().ok();
            } else if let Some(v) = line.strip_prefix("rename from ") {
                rename_from = unquote_git_path(v);
                cur.status = "renamed".into();
            } else if let Some(v) = line.strip_prefix("rename to ") {
                rename_to = unquote_git_path(v);
                cur.status = "renamed".into();
            } else if let Some(v) = line.strip_prefix("copy from ") {
                copy_from = unquote_git_path(v);
                cur.status = "copied".into();
            } else if let Some(v) = line.strip_prefix("copy to ") {
                copy_to = unquote_git_path(v);
                cur.status = "copied".into();
            } else if line.starts_with("--- ") {
                cur.old_path = path_from_header(line, "a/").unwrap_or_default();
            } else if line.starts_with("+++ ") {
                cur.new_path = path_from_header(line, "b/").unwrap_or_default();
            } else if line.starts_with("Binary files ") && line.ends_with(" differ") {
                cur.is_binary = true;
                let inner = line
                    .trim_start_matches("Binary files ")
                    .trim_end_matches(" differ");
                if let Some((a, b)) = inner.split_once(" and ") {
                    if a != "/dev/null" && cur.old_path.is_empty() {
                        cur.old_path = strip_prefix_path(a, "a/");
                    }
                    if b != "/dev/null" && cur.new_path.is_empty() {
                        cur.new_path = strip_prefix_path(b, "b/");
                    }
                }
            } else if line == "GIT binary patch" {
                cur.is_binary = true;
            }
            if !rename_from.is_empty() || !rename_to.is_empty() {
                if !rename_from.is_empty() {
                    cur.old_path = rename_from.clone();
                }
                if !rename_to.is_empty() {
                    cur.new_path = rename_to.clone();
                }
            }
            if !copy_from.is_empty() || !copy_to.is_empty() {
                if !copy_from.is_empty() {
                    cur.old_path = copy_from.clone();
                }
                if !copy_to.is_empty() {
                    cur.new_path = copy_to.clone();
                }
            }
            continue;
        }

        // Inside a hunk.
        if line.starts_with("@@") {
            if let Some((os, ol, ns, nl, section)) = parse_hunk_header(line) {
                old_line = os;
                new_line = ns;
                let cur = current.as_mut().unwrap();
                let idx = cur.hunks.len();
                let new_hunk = DiffHunk {
                    index: idx,
                    header: line.to_string(),
                    old_start: os,
                    old_lines: ol,
                    new_start: ns,
                    new_lines: nl,
                    section,
                    lines: Vec::new(),
                };
                cur.hunks.push(new_hunk.clone());
                hunk = Some(new_hunk);
            }
            continue;
        }
        if hunk.is_none() {
            continue;
        }
        if line.starts_with('\\') {
            let h = hunk.as_mut().unwrap();
            let li = h.lines.len();
            h.lines.push(DiffLine {
                kind: "noeol".into(),
                content: line.to_string(),
                old_line: None,
                new_line: None,
                hunk_index: h.index,
                line_index: li,
            });
            sync_hunk(&mut current, &hunk);
            continue;
        }
        if line.is_empty() {
            in_hunks = false;
            hunk = None;
            continue;
        }
        let marker = line.chars().next().unwrap_or(' ');
        // Preserve trailing CR on content like the TS parser (rawLine.slice(1)).
        let content = if raw_line.is_char_boundary(1) {
            raw_line[1..].to_string()
        } else {
            raw_line.chars().skip(1).collect()
        };
        if marker == ' ' {
            let h = hunk.as_mut().unwrap();
            let li = h.lines.len();
            h.lines.push(DiffLine {
                kind: "context".into(),
                content,
                old_line: Some(old_line),
                new_line: Some(new_line),
                hunk_index: h.index,
                line_index: li,
            });
            old_line += 1;
            new_line += 1;
        } else if marker == '-' {
            let h = hunk.as_mut().unwrap();
            let li = h.lines.len();
            h.lines.push(DiffLine {
                kind: "del".into(),
                content,
                old_line: Some(old_line),
                new_line: None,
                hunk_index: h.index,
                line_index: li,
            });
            current.as_mut().unwrap().deletions += 1;
            old_line += 1;
        } else if marker == '+' {
            let h = hunk.as_mut().unwrap();
            let li = h.lines.len();
            h.lines.push(DiffLine {
                kind: "add".into(),
                content,
                old_line: None,
                new_line: Some(new_line),
                hunk_index: h.index,
                line_index: li,
            });
            current.as_mut().unwrap().additions += 1;
            new_line += 1;
        } else {
            in_hunks = false;
        }
        sync_hunk(&mut current, &hunk);
    }
    finish(
        &mut current,
        &mut files,
        &mut hunk,
        &mut in_hunks,
        &mut diff_git_old,
        &mut diff_git_new,
        &mut rename_from,
        &mut rename_to,
        &mut copy_from,
        &mut copy_to,
    );
    files.retain(|f| !f.path.is_empty() || !f.old_path.is_empty() || !f.new_path.is_empty());
    files
}

fn sync_hunk(current: &mut Option<FileDiff>, hunk: &Option<DiffHunk>) {
    let (Some(cur), Some(h)) = (current.as_mut(), hunk.as_ref()) else {
        return;
    };
    if let Some(last) = cur.hunks.last_mut() {
        if last.index == h.index {
            *last = h.clone();
        }
    }
}

/// Build a patch containing selected hunks/lines from a parsed file diff.
pub fn build_patch_for_hunks(
    file: &FileDiff,
    selections: &[(usize, Option<Vec<usize>>)],
    reverse: bool,
) -> String {
    let mut out: Vec<String> = file.raw_headers.clone();
    if file.is_binary {
        return if file.hunks.is_empty() && !selections.is_empty() {
            format!("{}\n", out.join("\n"))
        } else {
            String::new()
        };
    }
    for (hunk_index, line_indices) in selections {
        let Some(hunk) = file.hunks.get(*hunk_index) else {
            continue;
        };
        let selected: Option<std::collections::HashSet<usize>> =
            line_indices.as_ref().map(|v| v.iter().copied().collect());
        let mut old_count = 0i64;
        let mut new_count = 0i64;
        let mut kept_changes = 0i64;
        let mut kept: Vec<String> = Vec::new();
        let mut previous_kept = false;
        for dl in &hunk.lines {
            if dl.kind == "context" {
                kept.push(format!(" {}", dl.content));
                old_count += 1;
                new_count += 1;
                previous_kept = true;
            } else if dl.kind == "noeol" {
                if previous_kept {
                    kept.push("\\ No newline at end of file".to_string());
                }
            } else {
                let include = match &selected {
                    None => true,
                    Some(set) => set.contains(&dl.line_index),
                };
                if !include {
                    if selected.is_some() {
                        if (reverse && dl.kind == "add") || (!reverse && dl.kind == "del") {
                            kept.push(format!(" {}", dl.content));
                            old_count += 1;
                            new_count += 1;
                            previous_kept = true;
                        } else {
                            previous_kept = false;
                        }
                    } else {
                        previous_kept = false;
                    }
                    continue;
                }
                let prefix = if dl.kind == "add" { '+' } else { '-' };
                kept.push(format!("{prefix}{}", dl.content));
                if dl.kind == "add" {
                    new_count += 1;
                } else {
                    old_count += 1;
                }
                kept_changes += 1;
                previous_kept = true;
            }
        }
        if selected.is_some() && kept_changes == 0 {
            continue;
        }
        let section = if hunk.section.is_empty() {
            String::new()
        } else {
            format!(" {}", hunk.section)
        };
        out.push(format!(
            "@@ -{},{} +{},{} @@{}",
            hunk.old_start, old_count, hunk.new_start, new_count, section
        ));
        out.extend(kept);
    }
    format!("{}\n", out.join("\n"))
}

pub fn build_partial_patch(
    file: &FileDiff,
    hunk_index: usize,
    line_indices: Option<Vec<usize>>,
    reverse: bool,
) -> String {
    build_patch_for_hunks(file, &[(hunk_index, line_indices)], reverse)
}

pub fn build_added_file_diff(path: &str, content: &str) -> FileDiff {
    let normalized = content.replace("\r\n", "\n");
    let has_trailing_newline = normalized.ends_with('\n');
    let body = if has_trailing_newline {
        &normalized[..normalized.len() - 1]
    } else {
        normalized.as_str()
    };
    let content_lines: Vec<&str> = if body.is_empty() && !has_trailing_newline {
        Vec::new()
    } else {
        body.split('\n').collect()
    };
    let mut lines: Vec<DiffLine> = content_lines
        .iter()
        .enumerate()
        .map(|(i, c)| DiffLine {
            kind: "add".into(),
            content: (*c).to_string(),
            old_line: None,
            new_line: Some((i + 1) as i64),
            hunk_index: 0,
            line_index: i,
        })
        .collect();
    if !has_trailing_newline && !lines.is_empty() {
        let li = lines.len();
        lines.push(DiffLine {
            kind: "noeol".into(),
            content: "\\ No newline at end of file".into(),
            old_line: None,
            new_line: None,
            hunk_index: 0,
            line_index: li,
        });
    }
    let raw_headers = vec![
        format!("diff --git a/{path} b/{path}"),
        "new file mode 100644".into(),
        "index 0000000..0000000".into(),
        "--- /dev/null".into(),
        format!("+++ b/{path}"),
    ];
    let hunks = if lines.is_empty() {
        Vec::new()
    } else {
        let add_count = lines.iter().filter(|l| l.kind == "add").count() as i64;
        vec![DiffHunk {
            index: 0,
            header: format!("@@ -0,0 +1,{} @@", lines.len()),
            old_start: 0,
            old_lines: 0,
            new_start: 1,
            new_lines: add_count,
            section: String::new(),
            lines,
        }]
    };
    let additions = hunks
        .first()
        .map(|h| h.lines.iter().filter(|l| l.kind == "add").count() as i64)
        .unwrap_or(0);
    FileDiff {
        old_path: String::new(),
        new_path: path.to_string(),
        path: path.to_string(),
        status: "added".into(),
        old_mode: None,
        new_mode: None,
        similarity: None,
        is_binary: false,
        raw_headers,
        hunks,
        additions,
        deletions: 0,
        old_content: None,
        new_content: None,
    }
}
