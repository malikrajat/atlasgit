use serde_json::{json, Map, Value};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

pub fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

static ID_COUNTER: AtomicU64 = AtomicU64::new(0);

/// Generates a random-looking UUID v4 string without pulling in an RNG crate's
/// runtime overhead. Combines the clock, a process counter and a hash of both.
pub fn new_id(prefix: &str) -> String {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let counter = ID_COUNTER.fetch_add(1, Ordering::Relaxed) as u128;
    let mut x = now ^ (counter.wrapping_mul(0x9E37_79B9_7F4A_7C15_u128));
    x ^= x >> 33;
    x = x.wrapping_mul(0xFF51_AFD7_ED55_8CCD_u128);
    x ^= x >> 33;
    x = x.wrapping_mul(0xC4CE_B9FE_1A85_EC53_u128);
    x ^= x >> 33;
    let hex = format!("{:032x}", x);
    let uuid = format!(
        "{}-{}-4{}-8{}-{}",
        &hex[0..8],
        &hex[8..12],
        &hex[13..16],
        &hex[17..20],
        &hex[20..32]
    );
    if prefix.is_empty() {
        uuid
    } else {
        format!("{}:{}", prefix, uuid)
    }
}

pub fn default_shortcuts() -> Value {
    json!({
        "app.commandPalette": "Ctrl+P",
        "app.openRepo": "Ctrl+O",
        "app.cloneRepo": "Ctrl+N",
        "app.initRepo": "Ctrl+I",
        "app.preferences": "Ctrl+Comma",
        "app.newTab": "Ctrl+T",
        "app.closeTab": "Ctrl+W",
        "app.reopenTab": "Ctrl+Shift+T",
        "app.toggleLeftPanel": "Ctrl+Alt+L",
        "app.refresh": "F5",
        "app.findCommit": "Ctrl+F",
        "app.zoomIn": "Ctrl+=",
        "app.zoomOut": "Ctrl+-",
        "app.zoomReset": "Ctrl+0",
        "git.pull": "Ctrl+Shift+L",
        "git.push": "Ctrl+Shift+P",
        "git.fetch": "Ctrl+Shift+F",
        "git.branch": "Ctrl+B",
        "git.stash": "Ctrl+Shift+S",
        "git.commit": "Ctrl+Enter",
        "git.undo": "Ctrl+Z",
        "git.redo": "Ctrl+Shift+Z",
        "view.radar": "Ctrl+Shift+U",
        "view.repoManagement": "Ctrl+Alt+O",
        "view.workspaces": "Ctrl+Shift+W",
        "view.agents": "Ctrl+Shift+A",
        "view.terminal": "Ctrl+`"
    })
}

pub fn default_layout() -> Value {
    json!({
        "tabs": [{ "id": "start", "kind": "start", "title": "Start", "pinned": true }],
        "activeTabId": "start",
        "leftWidth": 300,
        "rightWidth": 430,
        "leftCollapsed": false,
        "rightCollapsed": false,
        "zoom": 100,
        "terminalHeight": 230,
        "terminalOpen": false
    })
}

pub fn default_preferences() -> Value {
    json!({
        "theme": "dark",
        "customAccent": "#7da2ff",
        "customBackground": "#111827",
        "fontFamily": "\"Segoe UI Variable Text\", \"Inter\", \"Segoe UI\", system-ui, -apple-system, \"Ubuntu\", Cantarell, sans-serif",
        "fontSize": 14,
        "monoFont": "\"Cascadia Code\", \"JetBrains Mono\", \"Cascadia Mono\", Consolas, ui-monospace, monospace",
        "autoFetchInterval": 0,
        "autoPrune": true,
        "keepSubmodulesUpToDate": false,
        "defaultBranch": "main",
        "deleteOrigFiles": false,
        "autoGarbageCollection": true,
        "autoGcIntervalHours": 6,
        "autoGcGitRepositories": true,
        "autoGcRetentionDays": 30,
        "rememberTabs": true,
        "startPageDefault": true,
        "pinRepositoriesPage": true,
        "pinRepoGroupsPage": true,
        "reuseRepoTab": false,
        "gitExecutable": "git",
        "gitLongpaths": true,
        "gitAutoCrlf": "true",
        "extendedLogging": false,
        "proactiveConflictDetection": true,
        "toolbarLabels": true,
        "groupWorktreeTabs": true,
        "dateFormat": "DD/MM/YYYY",
        "dateTimeFormat": "DD/MM/YYYY @ h:mm A",
        "dateVerboseFormat": "D MMMM YYYY h:mm A",
        "externalEditor": "",
        "externalTerminal": "",
        "externalDiffTool": "",
        "externalMergeTool": "",
        "defaultCodingAgent": "claude",
        "customCodingAgentCommand": "",
        "codingAgentArgs": "",
        "setupCommands": [],
        "sshKeyPath": "",
        "sshPublicKeyPath": "",
        "useLocalSshAgent": true,
        "useCredentialManager": true,
        "gpgProgram": "gpg",
        "signingKey": "",
        "signCommitsDefault": false,
        "signTagsDefault": false,
        "desktopNotifications": true,
        "marketingNotifications": false,
        "notificationPosition": "bottom-right",
        "showRadarStatus": true,
        "autoResolveUi": "list",
        "graph": {
            "initialCommits": 1500,
            "lazyLoad": true,
            "showAllCommits": true,
            "compact": false,
            "firstParent": false,
            "showAuthor": true,
            "showDate": true,
            "showSha": false,
            "columnWidths": { "refs": 190, "graph": 120, "message": 460, "author": 150, "date": 140, "sha": 90 }
        },
        "ai": {
            "enabled": false,
            "activeProviderId": "",
            "globalInstructions": "",
            "commitInstructions": "",
            "explainInstructions": "",
            "conflictInstructions": "",
            "prInstructions": "",
            "redactSecrets": true,
            "confirmBeforeSend": true,
            "dailyRequestLimit": 0,
            "dailyTokenLimit": 0,
            "featureProviders": {}
        },
        "shortcuts": default_shortcuts(),
        "dismissedAiCoach": false,
        "defaultWorkspaceColor": "#6f8cff",
        "teamServerUrl": "",
        "teamAutoPublish": false,
        "crashReportingConsent": false,
        "telemetryEnabled": false,
        "editorTabSize": 2,
        "editorInsertSpaces": true,
        "terminalFontSize": 13,
        "terminalShell": "",
        "autoCheckUpdates": true,
        "updateRepo": "malikrajat/atlasgit",
        "skippedUpdateVersion": "",
        "lastUpdateCheckAt": 0,
        "language": "en",
        "notificationSound": true,
        "developerName": "Rajat Malik",
        "developerRole": "Full-Stack & Desktop App Developer",
        "developerWebsite": "",
        "developerEmail": "",
        "developerHireUrl": "",
        "developerContactUrl": "",
        "developerGitHub": "https://github.com/malikrajat",
        "prSavedSearches": [],
        "issueSavedSearches": [],
        "issueBranchLinks": {}
    })
}

pub fn merge_into(base: &mut Value, overlay: &Value) {
    match (base, overlay) {
        (Value::Object(b), Value::Object(o)) => {
            for (k, v) in o {
                match b.get_mut(k) {
                    Some(existing) => merge_into(existing, v),
                    None => {
                        b.insert(k.clone(), v.clone());
                    }
                }
            }
        }
        (b, o) => *b = o.clone(),
    }
}

/// Merge stored preferences over the defaults, preserving nested defaults for
/// graph settings, graph column widths, AI settings and keyboard shortcuts.
pub fn preferences_with_defaults(stored: Option<&str>) -> Value {
    let mut base = default_preferences();
    if let Some(Value::Object(stored_map)) =
        stored.and_then(|raw| serde_json::from_str::<Value>(raw).ok())
    {
        // Keep defaults for unknown/missing nested keys.
        merge_into(&mut base, &Value::Object(stored_map));
    }
    base
}

pub fn gitignore_templates() -> Value {
    json!({
        "Node": "node_modules/\ndist/\nbuild/\n.env\n*.log\n",
        "Python": "__pycache__/\n*.py[cod]\n.venv/\nvenv/\n.env\n",
        "Java": "target/\n*.class/\n.gradle/\nbuild/\n.idea/\n*.iml\n",
        "Go": "bin/\n*.exe\n*.test\n*.out\n",
        "Rust": "target/\nCargo.lock\n**/*.rs.bk\n",
        ".NET": "bin/\nobj/\n*.user\n.vs/\n",
        "Minimal": "*.log\n.DS_Store\nThumbs.db\n.env\n"
    })
}

pub fn license_templates() -> Value {
    let year = 2026;
    let mit = format!(
        "MIT License\n\nCopyright (c) {} {{{{author}}}}\n\nPermission is hereby granted, free of charge, to any person obtaining a copy\nof this software and associated documentation files (the \"Software\"), to deal\nin the Software without restriction, including without limitation the rights\nto use, copy, modify, merge, publish, distribute, sublicense, and/or sell\ncopies of the Software, and to permit persons to whom the Software is\nfurnished to do so, subject to the following conditions:\n\nThe above copyright notice and this permission notice shall be included in all\ncopies or substantial portions of the Software.\n\nTHE SOFTWARE IS PROVIDED \"AS IS\", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR\nIMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,\nFITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE\nAUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER\nLIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,\nOUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE\nSOFTWARE.\n",
        year
    );
    json!({
        "MIT": mit,
        "Apache-2.0": "Apache License\nVersion 2.0, January 2004\nhttp://www.apache.org/licenses/\n\nLicensed under the Apache License, Version 2.0 (the \"License\");\nyou may not use this file except in compliance with the License.\nYou may obtain a copy of the License at\n\n    http://www.apache.org/licenses/LICENSE-2.0\n\nUnless required by applicable law or agreed to in writing, software\ndistributed under the License is distributed on an \"AS IS\" BASIS,\nWITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.\n",
        "GPL-3.0": "GNU GENERAL PUBLIC LICENSE\nVersion 3, 29 June 2007\n\nThis program is free software: you can redistribute it and/or modify\nit under the terms of the GNU General Public License as published by\nthe Free Software Foundation, either version 3 of the License, or\n(at your option) any later version.\n\nSee https://www.gnu.org/licenses/gpl-3.0.txt for the full license text.\n"
    })
}

pub struct ProviderMeta {
    pub label: &'static str,
    pub category: &'static str,
    pub base_url: &'static str,
    pub token_label: &'static str,
    pub token_hint: &'static str,
    pub needs_base_url: bool,
}

pub fn provider_meta(kind: &str) -> Option<ProviderMeta> {
    let m = match kind {
        "github" => ProviderMeta {
            label: "GitHub",
            category: "hosting",
            base_url: "https://api.github.com",
            token_label: "Personal access token",
            token_hint:
                "ghp_… or github_pat_… (repo, read:user, read:org; add project for Projects)",
            needs_base_url: false,
        },
        "github-enterprise" => ProviderMeta {
            label: "GitHub Enterprise Server",
            category: "hosting",
            base_url: "https://github.example.com/api/v3",
            token_label: "Personal access token",
            token_hint: "Token from your GitHub Enterprise instance",
            needs_base_url: true,
        },
        "gitlab" => ProviderMeta {
            label: "GitLab",
            category: "hosting",
            base_url: "https://gitlab.com/api/v4",
            token_label: "Personal access token",
            token_hint: "glpat-… (api, read_user, read_repository)",
            needs_base_url: false,
        },
        "gitlab-self-managed" => ProviderMeta {
            label: "GitLab Self-Managed",
            category: "hosting",
            base_url: "https://gitlab.example.com/api/v4",
            token_label: "Personal access token",
            token_hint: "glpat-… from your GitLab instance",
            needs_base_url: true,
        },
        "bitbucket" => ProviderMeta {
            label: "Bitbucket Cloud",
            category: "hosting",
            base_url: "https://api.bitbucket.org/2.0",
            token_label: "App password / access token",
            token_hint: "App password or workspace/repository access token",
            needs_base_url: false,
        },
        "bitbucket-datacenter" => ProviderMeta {
            label: "Bitbucket Data Center",
            category: "hosting",
            base_url: "https://bitbucket.example.com",
            token_label: "Personal access token",
            token_hint: "HTTP access token (Bearer)",
            needs_base_url: true,
        },
        "azure-devops" => ProviderMeta {
            label: "Azure DevOps Services",
            category: "hosting",
            base_url: "https://dev.azure.com/your-org",
            token_label: "Personal access token",
            token_hint: "PAT with Code (Read & Write) and Work Items (Read & Write) scopes",
            needs_base_url: true,
        },
        "azure-devops-server" => ProviderMeta {
            label: "Azure DevOps Server",
            category: "hosting",
            base_url: "https://tfs.example.com/tfs/DefaultCollection",
            token_label: "Personal access token",
            token_hint: "PAT from your Azure DevOps Server (Code + Work Items scopes)",
            needs_base_url: true,
        },
        "jira" => ProviderMeta {
            label: "Jira Cloud",
            category: "issues",
            base_url: "https://your-domain.atlassian.net",
            token_label: "API token",
            token_hint: "Atlassian API token; enter your account email above",
            needs_base_url: true,
        },
        "jira-datacenter" => ProviderMeta {
            label: "Jira Data Center",
            category: "issues",
            base_url: "https://jira.example.com",
            token_label: "Personal access token",
            token_hint: "Jira PAT (Bearer) or password with username",
            needs_base_url: true,
        },
        "trello" => ProviderMeta {
            label: "Trello",
            category: "issues",
            base_url: "https://api.trello.com/1",
            token_label: "API token",
            token_hint: "Trello token; set API key in the username field or extra settings",
            needs_base_url: false,
        },
        _ => return None,
    };
    Some(m)
}

pub fn agent_labels() -> Value {
    json!({
        "claude": { "label": "Claude Code", "executable": "claude", "installHint": "Install Claude Code: npm install -g @anthropic-ai/claude-code" },
        "codex": { "label": "OpenAI Codex CLI", "executable": "codex", "installHint": "Install Codex CLI: npm install -g @openai/codex" },
        "copilot": { "label": "GitHub Copilot CLI", "executable": "copilot", "installHint": "Install Copilot CLI: npm install -g @github/copilot" },
        "gemini": { "label": "Gemini CLI", "executable": "gemini", "installHint": "Install Gemini CLI: npm install -g @google/gemini-cli" },
        "opencode": { "label": "OpenCode", "executable": "opencode", "installHint": "Install OpenCode: npm install -g opencode-ai" },
        "custom": { "label": "Custom command", "executable": "", "installHint": "Set a custom command in Preferences ▸ Tools & Agents." }
    })
}

pub fn json_obj(v: Value) -> Map<String, Value> {
    match v {
        Value::Object(m) => m,
        _ => Map::new(),
    }
}

/// Built-in AI provider presets. Categories and presets are data-driven so new
/// cloud providers can be added without changing the UI or backend machinery;
/// users can also create custom presets at runtime (stored per profile).
pub fn ai_provider_presets() -> Value {
    let p = |id: &str,
             name: &str,
             category: &str,
             kind: &str,
             base_url: &str,
             default_model: &str,
             models: &[&str],
             requires_key: bool,
             key_label: &str,
             key_hint: &str,
             docs_url: &str,
             notes: &str,
             badge: &str|
     -> Value {
        json!({
            "id": id, "name": name, "category": category, "kind": kind, "baseUrl": base_url,
            "defaultModel": default_model, "models": models, "requiresKey": requires_key,
            "keyLabel": key_label, "keyHint": key_hint,
            "docsUrl": if docs_url.is_empty() { Value::Null } else { json!(docs_url) },
            "notes": if notes.is_empty() { Value::Null } else { json!(notes) },
            "badge": if badge.is_empty() { Value::Null } else { json!(badge) },
            "custom": false
        })
    };
    json!([
        // ---- Cloud AI labs ----
        p("openai", "OpenAI", "Cloud AI labs", "openai-compatible", "https://api.openai.com/v1", "gpt-4.1-mini",
          &["gpt-4.1-mini", "gpt-4.1", "gpt-4o-mini", "gpt-4o", "o4-mini", "o3-mini"], true,
          "OpenAI API key", "sk-... from platform.openai.com/api-keys", "https://platform.openai.com/docs/api-reference/chat", "", ""),
        p("anthropic", "Anthropic Claude", "Cloud AI labs", "anthropic", "https://api.anthropic.com/v1", "claude-sonnet-4-5",
          &["claude-sonnet-4-5", "claude-haiku-4-5", "claude-opus-4-1", "claude-sonnet-4-0"], true,
          "Anthropic API key", "sk-ant-... from console.anthropic.com", "https://docs.anthropic.com/en/api/messages", "", ""),
        p("google-gemini", "Google Gemini", "Cloud AI labs", "openai-compatible", "https://generativelanguage.googleapis.com/v1beta/openai", "gemini-2.5-flash",
          &["gemini-2.5-pro", "gemini-2.5-flash", "gemini-2.0-flash", "gemini-2.5-flash-lite"], true,
          "Google AI Studio API key", "AIza... from aistudio.google.com/apikey", "https://ai.google.dev/gemini-api/docs/openai", "Uses Gemini's OpenAI-compatible endpoint.", ""),
        p("deepseek", "DeepSeek", "Cloud AI labs", "openai-compatible", "https://api.deepseek.com/v1", "deepseek-chat",
          &["deepseek-chat", "deepseek-reasoner"], true,
          "DeepSeek API key", "sk-... from platform.deepseek.com/api_keys", "https://api-docs.deepseek.com/", "DeepSeek exposes an OpenAI-compatible chat API.", "popular"),
        p("xai", "xAI Grok", "Cloud AI labs", "openai-compatible", "https://api.x.ai/v1", "grok-4",
          &["grok-4", "grok-3", "grok-3-mini", "grok-code-fast-1"], true,
          "xAI API key", "xai-... from console.x.ai", "https://docs.x.ai/docs/api-reference", "", ""),
        p("mistral", "Mistral AI", "Cloud AI labs", "openai-compatible", "https://api.mistral.ai/v1", "mistral-large-latest",
          &["mistral-large-latest", "mistral-medium-latest", "codestral-latest", "devstral-medium-latest", "mistral-small-latest"], true,
          "Mistral API key", "From console.mistral.ai/api-keys", "https://docs.mistral.ai/", "", ""),
        p("cohere", "Cohere", "Cloud AI labs", "openai-compatible", "https://api.cohere.ai/compatibility/v1", "command-a-03-2025",
          &["command-a-03-2025", "command-r-plus", "command-r", "command-r7b"], true,
          "Cohere API key", "From dashboard.cohere.com/api-keys", "https://docs.cohere.com/docs/compatibility-api", "Uses Cohere's OpenAI compatibility API.", ""),

        // ---- Routers & aggregators ----
        p("openrouter", "OpenRouter", "Routers & aggregators", "openai-compatible", "https://openrouter.ai/api/v1", "openai/gpt-4.1-mini",
          &["openai/gpt-4.1-mini", "anthropic/claude-sonnet-4.5", "deepseek/deepseek-chat", "google/gemini-2.5-flash", "qwen/qwen3-coder", "meta-llama/llama-3.3-70b-instruct"], true,
          "OpenRouter API key", "sk-or-... from openrouter.ai/keys", "https://openrouter.ai/docs", "Optional Extra headers: HTTP-Referer and X-Title for OpenRouter rankings.", ""),
        p("together", "Together AI", "Routers & aggregators", "openai-compatible", "https://api.together.xyz/v1", "meta-llama/Llama-3.3-70B-Instruct-Turbo",
          &["meta-llama/Llama-3.3-70B-Instruct-Turbo", "deepseek-ai/DeepSeek-V3", "Qwen/Qwen2.5-Coder-32B-Instruct", "mistralai/Mixtral-8x7B-Instruct-v0.1"], true,
          "Together API key", "From api.together.xyz/settings/api-keys", "https://docs.together.ai/", "", ""),
        p("fireworks", "Fireworks AI", "Routers & aggregators", "openai-compatible", "https://api.fireworks.ai/inference/v1", "accounts/fireworks/models/llama-v3p3-70b-instruct",
          &["accounts/fireworks/models/llama-v3p3-70b-instruct", "accounts/fireworks/models/deepseek-v3", "accounts/fireworks/models/qwen2p5-coder-32b-instruct"], true,
          "Fireworks API key", "fw_... from fireworks.ai/account/settings/api-keys", "https://docs.fireworks.ai/", "", ""),
        p("groq", "Groq", "Routers & aggregators", "openai-compatible", "https://api.groq.com/openai/v1", "llama-3.3-70b-versatile",
          &["llama-3.3-70b-versatile", "llama-3.1-8b-instant", "openai/gpt-oss-120b", "qwen/qwen3-32b", "moonshotai/kimi-k2-instruct"], true,
          "Groq API key", "gsk_... from console.groq.com/keys", "https://console.groq.com/docs/openai", "Groq exposes an OpenAI-compatible endpoint.", "fast"),
        p("cerebras", "Cerebras", "Routers & aggregators", "openai-compatible", "https://api.cerebras.ai/v1", "llama-3.3-70b",
          &["llama-3.3-70b", "qwen-3-32b", "gpt-oss-120b", "llama3.1-8b"], true,
          "Cerebras API key", "csk-... from cloud.cerebras.ai", "https://inference-docs.cerebras.ai/", "", "fast"),
        p("perplexity", "Perplexity", "Routers & aggregators", "openai-compatible", "https://api.perplexity.ai", "sonar",
          &["sonar", "sonar-pro", "sonar-reasoning", "sonar-reasoning-pro"], true,
          "Perplexity API key", "pplx-... from perplexity.ai/settings/api", "https://docs.perplexity.ai/", "Perplexity is web-grounded; avoid sending secrets or confidential code.", ""),
        p("huggingface", "Hugging Face Inference Providers", "Routers & aggregators", "openai-compatible", "https://router.huggingface.co/v1", "Qwen/Qwen2.5-Coder-32B-Instruct",
          &["Qwen/Qwen2.5-Coder-32B-Instruct", "meta-llama/Llama-3.1-8B-Instruct", "deepseek-ai/DeepSeek-V3"], true,
          "Hugging Face access token", "hf_... from huggingface.co/settings/tokens", "https://huggingface.co/docs/inference-providers", "", ""),
        p("nvidia-nim", "NVIDIA NIM", "Routers & aggregators", "openai-compatible", "https://integrate.api.nvidia.com/v1", "meta/llama-3.3-70b-instruct",
          &["meta/llama-3.3-70b-instruct", "deepseek-ai/deepseek-r1", "qwen/qwen2.5-coder-32b-instruct", "nvidia/llama-3.1-nemotron-70b-instruct"], true,
          "NVIDIA API key", "nvapi-... from build.nvidia.com", "https://docs.nvidia.com/nim/", "", ""),

        // ---- Developer & coding platforms ----
        p("github-models", "GitHub Models", "Developer & coding platforms", "openai-compatible", "https://models.github.ai/inference", "openai/gpt-4o-mini",
          &["openai/gpt-4o-mini", "openai/gpt-4.1", "meta/Llama-3.3-70B-Instruct", "deepseek/DeepSeek-V3-0324", "xai/grok-3-mini", "microsoft/Phi-4"], true,
          "GitHub personal access token", "Fine-grained PAT with Models read permission (or GitHub Models access token)", "https://docs.github.com/en/github-models", "OpenAI-compatible GitHub Models endpoint. If your account uses the legacy endpoint, set Base URL to https://models.inference.ai.azure.com.", "github"),
        p("github-copilot", "GitHub Copilot (compatible endpoint)", "Developer & coding platforms", "openai-compatible", "https://api.githubcopilot.com", "gpt-4o",
          &["gpt-4o", "gpt-4.1", "claude-sonnet-4", "o3-mini", "gemini-2.0-flash"], true,
          "GitHub Copilot token", "Token accepted by the Copilot API (from a Copilot-enabled account/device flow or compatible tooling)", "https://docs.github.com/en/copilot", "Uses the OpenAI-compatible GitHub Copilot chat endpoint. Token availability depends on your GitHub account and Copilot setup; use OpenCode Go/Console / GitHub Models / a custom endpoint if direct Copilot tokens are unavailable.", "compatible"),
        p("opencode-go", "OpenCode Go (Console subscription)", "Developer & coding platforms", "openai-compatible", "https://opencode.ai/inference/go/openai/v1", "glm-5.3",
          &["glm-5.3", "glm-5.4", "glm-5.3-flash", "kimi-k3", "kimi-k3.1-pro", "deepseek-v4.1-flash", "deepseek-v4.1-flash-fast", "deepseek-v4-pro", "gpt-5.6-luna", "gpt-6-luna", "claude-haiku-5-5", "gemini-4-argon", "grok-4.7", "qwen4-max", "qwen3.8-max", "qwen3.8-flash", "qwen3.7-plus", "minimax-m4", "minimax-m3.1-flash", "minimax-m3", "step-5", "mimo-v2.6-pro", "mimo-v2.6-flash", "longcat-2.5", "hy4", "hy4-flash", "muse-ember-1.1", "muse-spark-1.2", "muse-spark-1.3", "beam-contributor", "subq-savant-1.4-free", "iceman-contributor-free"], true,
          "OpenCode Go API key", "oc_sk_... personal API key from opencode.ai/console (API keys); requires an active Go or Go Plus subscription", "https://opencode.ai/console/go", "OpenCode Go is OpenCode's fixed-price subscription for open-weight coding models (Go, Go Plus or Go Teams). In the Console (opencode.ai/console) select your workspace, open API keys, create a personal API key (oc_sk_...), paste it above, click Test connection, then Save provider — no atlasgit login needed. Uses the Console Go OpenAI-compatible Chat Completions gateway at https://opencode.ai/inference/go/openai/v1. atlasgit automatically sends its own atlasgit User-Agent and a stable x-opencode-session header as required by Go. Requires an active Go subscription; available model IDs may change, so edit the Model field freely.", "opencode"),
        p("opencode-console", "OpenCode Console (pay-as-you-go)", "Developer & coding platforms", "openai-compatible", "https://opencode.ai/inference/openai/v1", "glm-5.3",
          &["glm-5.3", "glm-5.3-flash", "deepseek-v4.1-flash", "deepseek-v4-pro", "claude-sonnet-5-5", "claude-opus-5-5", "claude-haiku-5-5", "gpt-6.1-sol", "gpt-6-luna", "gpt-5.6-terra", "gpt-5.4-mini", "gemini-3.8-flash", "gemini-4-argon", "grok-4.7", "kimi-k3", "kimi-k3.1-pro", "minimax-m3", "qwen3.8-max", "qwen3.8-flash", "mistral-large-4"], true,
          "OpenCode Console API key", "oc_sk_... personal API key from opencode.ai/console (API keys), or a service account key", "https://opencode.ai/console", "OpenCode Console is OpenCode's pay-as-you-go AI gateway and the successor to OpenCode Zen. Add credit in Billing, create an API key under API keys in the Console, paste it above, click Test connection, then Save provider — no atlasgit login needed. Uses https://opencode.ai/inference/openai/v1/chat/completions; Console translates every text model to Chat Completions. Free-tier chat models are only available inside OpenCode itself, so use paid or Go models here. atlasgit sends its own atlasgit User-Agent and a stable x-opencode-session header automatically.", "opencode"),
        p("opencode-zen", "OpenCode Zen (legacy alias)", "Developer & coding platforms", "openai-compatible", "https://opencode.ai/zen/v1", "glm-5.3",
          &["glm-5.3", "deepseek-v4.1-flash", "claude-sonnet-5-5", "gpt-6.1-sol", "gemini-3.8-flash", "kimi-k3"], true,
          "OpenCode Console API key", "oc_sk_... from opencode.ai/console (API keys); legacy sk-... keys may also work", "https://opencode.ai/console", "Legacy OpenCode Zen alias. OpenCode Zen is now part of OpenCode Console; prefer the OpenCode Console or OpenCode Go presets. This alias forwards to the Console gateway and defaults to a current model ID instead of the retired grok-code model. Paste your Console API key, click Test connection, then Save provider.", "opencode"),
        p("qwen-dashscope", "Alibaba Qwen (DashScope)", "Developer & coding platforms", "openai-compatible", "https://dashscope-intl.aliyuncs.com/compatible-mode/v1", "qwen3-coder-plus",
          &["qwen3-coder-plus", "qwen3-coder-flash", "qwen-max", "qwen-plus"], true,
          "DashScope API key", "sk-... from dashscope.console.aliyun.com", "https://www.alibabacloud.com/help/en/model-studio/compatibility-of-openai-with-dashscope", "", ""),
        p("moonshot", "Moonshot Kimi", "Emerging & regional labs", "openai-compatible", "https://api.moonshot.ai/v1", "kimi-k2-0905-preview",
          &["kimi-k2-0905-preview", "kimi-k2-turbo-preview", "moonshot-v1-128k", "moonshot-v1-32k"], true,
          "Moonshot API key", "sk-... from platform.moonshot.ai", "https://platform.moonshot.ai/docs", "", ""),
        p("zai", "Z.AI GLM", "Emerging & regional labs", "openai-compatible", "https://api.z.ai/api/paas/v4", "glm-4.6",
          &["glm-4.6", "glm-4.5", "glm-4.5-air", "glm-4.5-flash"], true,
          "Z.AI API key", "From z.ai/manage-apikey/apikey-list", "https://docs.z.ai/", "", ""),
        p("minimax", "MiniMax", "Emerging & regional labs", "openai-compatible", "https://api.minimax.io/v1", "MiniMax-M2",
          &["MiniMax-M2", "MiniMax-Text-01", "MiniMax-M1"], true,
          "MiniMax API key", "From platform.minimax.io", "https://platform.minimax.io/docs", "", ""),
        p("siliconflow", "SiliconFlow", "Emerging & regional labs", "openai-compatible", "https://api.siliconflow.com/v1", "deepseek-ai/DeepSeek-V3.2",
          &["deepseek-ai/DeepSeek-V3.2", "Qwen/Qwen3-Coder-480B-A35B-Instruct", "moonshotai/Kimi-K2-Instruct"], true,
          "SiliconFlow API key", "From cloud.siliconflow.com", "https://docs.siliconflow.com/", "", ""),

        // ---- Enterprise & gateways ----
        p("azure-openai", "Azure OpenAI", "Enterprise & gateways", "azure-openai", "https://YOUR-RESOURCE.openai.azure.com", "YOUR-DEPLOYMENT-NAME",
          &["YOUR-DEPLOYMENT-NAME", "gpt-4.1-mini", "gpt-4o-mini", "gpt-4.1"], true,
          "Azure OpenAI API key", "Key from Azure Portal ? OpenAI resource ? Keys and Endpoint", "https://learn.microsoft.com/azure/ai-services/openai/reference", "Set Base URL to your resource endpoint and Model to your deployment name. API version defaults to 2024-10-21.", "azure"),
        p("azure-ai-foundry", "Azure AI Foundry", "Enterprise & gateways", "openai-compatible", "https://YOUR-RESOURCE.services.ai.azure.com/openai/v1", "gpt-4.1-mini",
          &["gpt-4.1-mini", "gpt-4.1", "gpt-4o", "o4-mini"], true,
          "Azure AI Foundry API key", "Key from your Azure AI Foundry project", "https://learn.microsoft.com/azure/ai-foundry/", "Replace the Base URL with your Foundry project endpoint; also supports Entra ID bearer keys via Extra headers.", ""),
        p("litellm-gateway", "LiteLLM / Internal LLM Gateway", "Enterprise & gateways", "openai-compatible", "http://127.0.0.1:4000/v1", "gpt-4.1-mini",
          &["gpt-4.1-mini", "claude-sonnet-4-5", "deepseek-chat", "local-model"], false,
          "Gateway API key (optional)", "Use the virtual key configured in your LiteLLM/gateway proxy", "https://docs.litellm.ai/", "Point at any OpenAI-compatible internal gateway (LiteLLM, Portkey, Kong AI Gateway, vLLM, Ollama proxy). 127.0.0.1 URLs do not require a key.", "gateway"),

        // ---- Local & offline ----
        p("ollama", "Ollama (local)", "Local & offline", "ollama", "http://127.0.0.1:11434", "qwen2.5-coder:7b",
          &["qwen2.5-coder:7b", "qwen2.5-coder:14b", "llama3.2:3b", "deepseek-r1:7b", "codellama:7b"], false,
          "Ollama API key (not required)", "No key needed for local Ollama unless protected by a reverse proxy", "https://github.com/ollama/ollama/blob/main/docs/api.md", "Uses Ollama's native /api/chat endpoint. Start Ollama and pull a model first: ollama pull qwen2.5-coder:7b", "local"),
        p("lmstudio", "LM Studio (local)", "Local & offline", "openai-compatible", "http://127.0.0.1:1234/v1", "local-model",
          &["local-model", "qwen2.5-coder-7b-instruct", "llama-3.2-3b-instruct"], false,
          "API key (not required locally)", "Optional if LM Studio server requires auth", "https://lmstudio.ai/docs/api/openai-api", "Enable the LM Studio local server (Developer tab) and use its loaded model identifier.", "local"),
        p("vllm", "vLLM (local/private)", "Local & offline", "openai-compatible", "http://127.0.0.1:8000/v1", "local-model",
          &["local-model", "Qwen/Qwen2.5-Coder-7B-Instruct", "meta-llama/Llama-3.1-8B-Instruct"], false,
          "API key (optional)", "Pass the --api-key value if your vLLM server enables authentication", "https://docs.vllm.ai/en/latest/serving/openai_compatible_server.html", "Point at your vLLM OpenAI-compatible server; replace 127.0.0.1 with your server host.", "local"),
        p("llamacpp", "llama.cpp server (local)", "Local & offline", "openai-compatible", "http://127.0.0.1:8080/v1", "local-model",
          &["local-model", "gpt-4o-mini"], false,
          "API key (optional)", "Only if you started llama-server with --api-key", "https://github.com/ggml-org/llama.cpp/tree/master/tools/server", "llama-server exposes an OpenAI-compatible /v1/chat/completions endpoint.", "local"),

        // ---- Custom / future providers ----
        p("custom-openai", "Custom OpenAI-compatible / future provider", "Custom & future providers", "openai-compatible", "https://your-provider.example/v1", "",
          &[], false,
          "API key (if required)", "Key for the custom endpoint (encrypted locally)", "", "Use this for any new or future provider exposing an OpenAI-compatible /chat/completions API. Enter the Base URL (include /v1 if needed), model ID, and optional API key/Extra headers. You can save these settings as a reusable custom preset.", "future"),
        p("custom-anthropic", "Custom Anthropic-compatible / future provider", "Custom & future providers", "anthropic", "https://your-provider.example/v1", "",
          &[], false,
          "API key (if required)", "Key for the custom Anthropic Messages endpoint", "", "Any endpoint implementing POST {baseUrl}/messages with Anthropic Messages API semantics.", "future"),
        p("custom-azure", "Custom Azure OpenAI endpoint", "Custom & future providers", "azure-openai", "https://YOUR-RESOURCE.openai.azure.com", "",
          &[], false,
          "API key (if required)", "Azure OpenAI key", "", "Azure OpenAI-compatible deployment on a sovereign or custom domain; enter deployment name as Model and optionally edit API version.", "future"),
        p("custom-ollama", "Custom Ollama / self-hosted model server", "Custom & future providers", "ollama", "http://127.0.0.1:11434", "",
          &[], false,
          "API key (not required)", "Optional reverse-proxy auth key", "", "Point at a remote/self-hosted Ollama-compatible /api/chat server.", "future")
    ])
}

/// Feature groups for optional per-feature provider routing.
pub fn ai_feature_groups() -> Value {
    json!([
        { "id": "commit", "label": "Commit messages & planning", "features": ["commit-message", "commit-composer"] },
        { "id": "explain", "label": "Summaries & code review", "features": ["explain-commit", "explain-commits", "explain-branch", "explain-working", "explain-file", "pre-commit-review", "code-review", "changelog"] },
        { "id": "conflict", "label": "Conflict resolution", "features": ["conflict-resolution"] },
        { "id": "pr", "label": "Pull request text", "features": ["pr-title", "pr-description"] },
        { "id": "stash", "label": "Stash messages", "features": ["stash-message"] },
        { "id": "custom", "label": "Custom prompts & quick tasks", "features": ["custom", "branch-name", "gitignore"] }
    ])
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn radar_preferences_use_current_keys() {
        let stored = json!({
            "showRadarStatus": false,
            "shortcuts": { "view.radar": "Ctrl+Alt+R", "app.openRepo": "Ctrl+O" }
        });
        let prefs = preferences_with_defaults(Some(&stored.to_string()));
        assert_eq!(prefs["showRadarStatus"], json!(false));
        assert_eq!(prefs["shortcuts"]["view.radar"], json!("Ctrl+Alt+R"));
        assert_eq!(prefs["shortcuts"]["app.openRepo"], json!("Ctrl+O"));
    }
}
