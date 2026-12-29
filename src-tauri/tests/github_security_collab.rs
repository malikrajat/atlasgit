#![recursion_limit = "512"]
mod common;

use atlasgit_lib::services::logger::Logger;
use atlasgit_lib::services::providers::ProviderService;
use atlasgit_lib::store::Store;
use base64::Engine;
use common::*;
use serde_json::json;
use std::process::Command;
use std::sync::{Arc, Mutex};

fn make_providers(label: &str) -> (Arc<ProviderService>, Arc<Mutex<Store>>) {
    let store = Arc::new(Mutex::new(Store::open(":memory:").unwrap()));
    let logdir = std::env::temp_dir().join(format!(
        "atlasgit-provider-{}-{}",
        label,
        std::process::id()
    ));
    let logger = Arc::new(Logger::new_headless(logdir.to_str().unwrap()));
    (Arc::new(ProviderService::new(store.clone(), logger)), store)
}

fn git(args: &[&str]) -> String {
    let out = Command::new("git").args(args).output().expect("run git");
    assert!(
        out.status.success(),
        "git {:?} failed: {}",
        args,
        String::from_utf8_lossy(&out.stderr)
    );
    String::from_utf8_lossy(&out.stdout).to_string()
}

#[test]
fn github_security_organizations_collaboration_flow_with_mock_server() {
    let public_key = base64::engine::general_purpose::STANDARD.encode([9u8; 32]);
    let server = MockServer::start(move |req| {
        let full = req.path.as_str();
        let path = full.split('?').next().unwrap_or("").to_string();
        let m = req.method.as_str();
        let p = path.as_str();
        if p == "/api/graphql" {
            let body = req.json();
            let query = body["query"].as_str().unwrap_or("");
            let vars = &body["variables"];
            if query.ends_with("){id}}") || query.contains("{organization(login:$owner){id}}") {
                return (200, json!({ "data": { "organization": { "id": "O_1" }, "repository": { "id": "R_1" }, "user": { "id": "U_1" } } }).to_string());
            }
            if query.contains("sponsorshipsAsMaintainer") {
                return (200, json!({ "data": { "user": {
                    "sponsorshipsAsMaintainer": { "totalCount": 1, "nodes": [{
                        "id": "SP_1", "createdAt": "2026-01-01T00:00:00Z", "isOneTimePayment": false,
                        "tier": { "name": "Gold", "monthlyPriceInCents": 2000, "isOneTime": false },
                        "sponsorEntity": { "__typename": "User", "login": "sponsor1", "name": "Sponsor One", "avatarUrl": "https://a/s1" }
                    }] },
                    "sponsorshipsAsSponsor": { "totalCount": 0, "nodes": [] }
                } } }).to_string());
            }
            if query.contains("discussionCategories") {
                return (200, json!({ "data": { "repository": { "discussionCategories": { "nodes": [
                    { "id": "DC_1", "name": "Announcements", "emoji": ":mega:", "description": "News", "isAnswerable": false, "slug": "announcements" },
                    { "id": "DC_2", "name": "Q&A", "emoji": ":question:", "description": "Questions", "isAnswerable": true, "slug": "q-a" }
                ] } } } }).to_string());
            }
            if query.contains("createDiscussion(") || query.contains("createDiscussion(input") {
                return (200, json!({ "data": { "createDiscussion": { "discussion": {
                    "id": "D_2", "number": 2, "title": "New discussion", "body": "Body", "url": "https://github.com/acme/app/discussions/2",
                    "createdAt": "2026-01-05T00:00:00Z", "updatedAt": "2026-01-05T00:00:00Z", "upvoteCount": 0, "locked": false, "isAnswered": false, "state": "OPEN",
                    "author": { "login": "alice" }, "category": { "id": "DC_1", "name": "Announcements", "emoji": ":mega:" }, "comments": { "totalCount": 0 }
                } } } }).to_string());
            }
            if query.contains("updateDiscussion(") || query.contains("updateDiscussion(input") {
                return (200, json!({ "data": { "updateDiscussion": { "discussion": {
                    "id": "D_1", "number": 1, "title": "Updated title", "body": "Updated body", "url": "https://github.com/acme/app/discussions/1",
                    "createdAt": "2026-01-01T00:00:00Z", "updatedAt": "2026-01-05T00:00:00Z", "upvoteCount": 1, "locked": false, "isAnswered": false, "state": "OPEN",
                    "author": { "login": "alice" }, "category": { "id": "DC_2", "name": "Q&A", "emoji": ":question:" }, "comments": { "totalCount": 0 }
                } } } }).to_string());
            }
            if query.contains("addDiscussionComment") {
                return (200, json!({ "data": { "addDiscussionComment": { "comment": {
                    "id": "DCC_3", "databaseId": 3, "body": "A reply", "createdAt": "2026-01-06T00:00:00Z", "updatedAt": "2026-01-06T00:00:00Z",
                    "url": "https://github.com/acme/app/discussions/1#discussioncomment-3", "isAnswer": false, "author": { "login": "alice" }
                } } } }).to_string());
            }
            if query.contains("updateDiscussionComment") {
                return (200, json!({ "data": { "updateDiscussionComment": { "comment": {
                    "id": "DCC_1", "databaseId": 1, "body": "Updated comment", "createdAt": "2026-01-02T00:00:00Z", "updatedAt": "2026-01-06T00:00:00Z", "isAnswer": false, "author": { "login": "bob" }
                } } } }).to_string());
            }
            if query.contains("deleteDiscussionComment") {
                return (200, json!({ "data": { "deleteDiscussionComment": { "comment": { "id": "DCC_1" } } } }).to_string());
            }
            if query.contains("deleteDiscussion") {
                return (
                    200,
                    json!({ "data": { "deleteDiscussion": { "discussion": { "id": "D_1" } } } })
                        .to_string(),
                );
            }
            if query.contains("unlockLockable") {
                return (200, json!({ "data": { "unlockLockable": { "unlockedRecord": { "locked": false } } } }).to_string());
            }
            if query.contains("lockLockable") {
                return (
                    200,
                    json!({ "data": { "lockLockable": { "lockedRecord": { "locked": true } } } })
                        .to_string(),
                );
            }
            if query.contains("markDiscussionCommentAsAnswer") {
                return (200, json!({ "data": { "markDiscussionCommentAsAnswer": { "discussion": { "id": "D_1", "isAnswered": true } } } }).to_string());
            }
            if query.contains("unmarkDiscussionCommentAsAnswer") {
                return (200, json!({ "data": { "unmarkDiscussionCommentAsAnswer": { "discussion": { "id": "D_1", "isAnswered": false } } } }).to_string());
            }
            if query.contains("discussion(number") {
                return (200, json!({ "data": { "repository": { "discussion": {
                    "id": "D_1", "number": 1, "title": "Welcome", "body": "Hello world", "url": "https://github.com/acme/app/discussions/1",
                    "createdAt": "2026-01-01T00:00:00Z", "updatedAt": "2026-01-02T00:00:00Z", "upvoteCount": 3, "locked": false, "isAnswered": true, "state": "OPEN",
                    "author": { "login": "alice" }, "category": { "id": "DC_2", "name": "Q&A", "emoji": ":question:" },
                    "answer": { "id": "DCC_2", "author": { "login": "bob" }, "body": "Use --force", "createdAt": "2026-01-02T00:00:00Z" },
                    "comments": { "totalCount": 2, "pageInfo": { "hasNextPage": false, "endCursor": null }, "nodes": [
                        { "id": "DCC_1", "databaseId": 1, "isAnswer": false, "body": "Question", "createdAt": "2026-01-02T00:00:00Z", "updatedAt": "2026-01-02T00:00:00Z", "author": { "login": "bob" }, "replies": { "totalCount": 0, "nodes": [] } },
                        { "id": "DCC_2", "databaseId": 2, "isAnswer": true, "body": "Use --force", "createdAt": "2026-01-02T00:00:00Z", "updatedAt": "2026-01-02T00:00:00Z", "author": { "login": "carol" }, "replies": { "totalCount": 0, "nodes": [] } }
                    ] }
                } } } }).to_string());
            }
            if query.contains("discussions(first") {
                return (200, json!({ "data": { "repository": { "discussions": {
                    "totalCount": 1, "pageInfo": { "hasNextPage": false, "endCursor": null }, "nodes": [{
                        "id": "D_1", "number": 1, "title": "Welcome", "body": "Hello world", "url": "https://github.com/acme/app/discussions/1",
                        "createdAt": "2026-01-01T00:00:00Z", "updatedAt": "2026-01-02T00:00:00Z", "upvoteCount": 3, "locked": false, "isAnswered": true, "state": "OPEN",
                        "author": { "login": "alice" }, "category": { "id": "DC_2", "name": "Q&A", "emoji": ":question:" },
                        "answer": { "id": "DCC_2", "author": { "login": "bob" }, "body": "Use --force" }, "comments": { "totalCount": 2 }
                    }]
                } } } }).to_string());
            }
            if query.contains("createProjectV2View") || query.contains("updateProjectV2View") {
                let key = if query.contains("updateProjectV2View") {
                    "updateProjectV2View"
                } else {
                    "createProjectV2View"
                };
                return (200, json!({ "data": { key: { "projectV2View": { "id": "PV_VIEW2", "number": 2, "name": "Board 2", "layout": "BOARD", "filter": "is:open" } } } }).to_string());
            }
            if query.contains("deleteProjectV2View") {
                return (200, json!({ "data": { "deleteProjectV2View": { "deletedProjectV2ViewId": "PV_VIEW2" } } }).to_string());
            }
            if query.contains("workflows(first") {
                return (200, json!({ "data": { "node": { "workflows": { "totalCount": 1, "nodes": [
                    { "id": "PWF_1", "number": 1, "name": "Item closed", "enabled": true, "createdAt": "2026-01-01T00:00:00Z", "updatedAt": "2026-01-01T00:00:00Z" }
                ] } } } }).to_string());
            }
            if query.contains("deleteProjectV2Workflow") {
                return (200, json!({ "data": { "deleteProjectV2Workflow": { "deletedWorkflowId": "PWF_1" } } }).to_string());
            }
            if query.contains("projectV2(number") || query.contains("node(id:$id){... on ProjectV2{id number title shortDescription readme url closed public") {
                return (200, json!({ "data": {
                    "node": { "id": "PVT_1", "number": 1, "title": "Roadmap", "shortDescription": "Core roadmap", "readme": "Readme", "url": "https://github.com/orgs/acme/projects/1", "closed": false, "public": false, "createdAt": "2026-01-01T00:00:00Z", "updatedAt": "2026-01-02T00:00:00Z", "creator": { "login": "alice" }, "items": { "totalCount": 2 }, "views": { "totalCount": 1, "nodes": [{ "id": "PV_VIEW1", "number": 1, "name": "Board", "layout": "BOARD", "filter": "is:open" }] },
                        "fields": { "nodes": [
                            { "id": "PVF_1", "name": "Status", "dataType": "SINGLE_SELECT", "options": [{ "id": "OPT_1", "name": "Todo", "color": "GRAY" }, { "id": "OPT_2", "name": "Done", "color": "GREEN" }] },
                            { "id": "PVF_2", "name": "Estimate", "dataType": "NUMBER" }
                        ] } },
                    "organization": { "projectV2": { "id": "PVT_1", "number": 1, "title": "Roadmap", "shortDescription": "Core roadmap", "readme": "Readme", "url": "https://github.com/orgs/acme/projects/1", "closed": false, "public": false, "createdAt": "2026-01-01T00:00:00Z", "updatedAt": "2026-01-02T00:00:00Z", "creator": { "login": "alice" }, "items": { "totalCount": 2 }, "views": { "totalCount": 1, "nodes": [] }, "fields": { "nodes": [] } } }
                } }).to_string());
            }
            if query.contains("projectsV2(first") {
                return (200, json!({ "data": { "organization": { "projectsV2": {
                    "totalCount": 1, "pageInfo": { "hasNextPage": false, "endCursor": null }, "nodes": [{
                        "id": "PVT_1", "number": 1, "title": "Roadmap", "shortDescription": "Core roadmap", "url": "https://github.com/orgs/acme/projects/1", "closed": false, "public": false,
                        "createdAt": "2026-01-01T00:00:00Z", "updatedAt": "2026-01-02T00:00:00Z", "creator": { "login": "alice" },
                        "items": { "totalCount": 2 }, "views": { "totalCount": 1, "nodes": [{ "id": "PV_VIEW1", "number": 1, "name": "Board", "layout": "BOARD", "filter": "is:open" }] },
                        "_owner_id_check": {}
                    }]
                } } } }).to_string());
            }
            if query.contains("projectsV2") && query.contains("{id}") {
                return (200, json!({ "data": { "organization": { "id": "O_1" }, "repository": { "id": "R_1" }, "user": { "id": "U_1" } } }).to_string());
            }
            if query.contains("createProjectV2(") || query.contains("createProjectV2(input") {
                return (200, json!({ "data": { "createProjectV2": { "projectV2": {
                    "id": "PVT_2", "number": 2, "title": "New project", "shortDescription": "Short", "readme": "", "url": "https://github.com/orgs/acme/projects/2",
                    "closed": false, "public": false, "createdAt": "2026-01-05T00:00:00Z", "updatedAt": "2026-01-05T00:00:00Z", "creator": { "login": "alice" }, "items": { "totalCount": 0 }, "views": { "totalCount": 0, "nodes": [] }
                } } } }).to_string());
            }
            if query.contains("updateProjectV2(") || query.contains("updateProjectV2(input") {
                let pid = vars["input"]["projectId"].as_str().unwrap_or("PVT_1");
                let title = vars["input"]["title"].as_str().unwrap_or("Roadmap v2");
                return (200, json!({ "data": { "updateProjectV2": { "projectV2": {
                    "id": pid, "number": 1, "title": title, "shortDescription": "Updated", "readme": "", "url": "https://github.com/orgs/acme/projects/1",
                    "closed": false, "public": true, "createdAt": "2026-01-01T00:00:00Z", "updatedAt": "2026-01-06T00:00:00Z", "creator": { "login": "alice" }, "items": { "totalCount": 2 }, "views": { "totalCount": 1, "nodes": [] }
                } } } }).to_string());
            }
            if query.contains("deleteProjectV2(") || query.contains("deleteProjectV2(input") {
                return (
                    200,
                    json!({ "data": { "deleteProjectV2": { "projectV2": { "id": "PVT_2" } } } })
                        .to_string(),
                );
            }
            if query.contains("addProjectV2ItemById") {
                return (
                    200,
                    json!({ "data": { "addProjectV2ItemById": { "item": { "id": "PVTI_9" } } } })
                        .to_string(),
                );
            }
            if query.contains("deleteProjectV2Item") {
                return (
                    200,
                    json!({ "data": { "deleteProjectV2Item": { "deletedItemId": "PVTI_9" } } })
                        .to_string(),
                );
            }
            if query.contains("updateProjectV2ItemFieldValue") {
                return (200, json!({ "data": { "updateProjectV2ItemFieldValue": { "projectV2Item": { "id": "PVTI_1" } } } }).to_string());
            }
            if query.contains("clearProjectV2ItemFieldValue") {
                return (200, json!({ "data": { "clearProjectV2ItemFieldValue": { "projectV2Item": { "id": "PVTI_1" } } } }).to_string());
            }
            if query.contains("items(first") {
                return (200, json!({ "data": { "node": { "items": {
                    "totalCount": 1, "pageInfo": { "hasNextPage": false, "endCursor": null }, "nodes": [{
                        "id": "PVTI_1", "type": "ISSUE", "content": { "__typename": "Issue", "id": "I_1", "number": 42, "title": "Fix bug", "state": "OPEN", "url": "https://github.com/acme/app/issues/42", "body": "Bug body", "repository": { "nameWithOwner": "acme/app" } },
                        "fieldValues": { "nodes": [
                            { "__typename": "ProjectV2ItemFieldSingleSelectValue", "name": "Todo", "field": { "name": "Status" } },
                            { "__typename": "ProjectV2ItemFieldNumberValue", "number": 3, "field": { "name": "Estimate" } }
                        ] }
                    }]
                } } } }).to_string());
            }
            if query.contains("views(first") {
                return (200, json!({ "data": { "node": { "views": { "totalCount": 1, "nodes": [{ "id": "PV_VIEW1", "number": 1, "name": "Board", "layout": "BOARD", "filter": "is:open" }] } } } }).to_string());
            }
            if (query.contains("createDiscussion")
                || query.contains("repository(owner:$owner,name:$repo){discussionCategories")
                || query.contains("repository(owner:$owner,name:$repo){discussions")
                || query.contains("repository(owner:$owner,name:$repo){discussion(number")
                || query.contains("repository(owner:$owner,name:$repo){id}"))
                && query.contains("{id}}")
            {
                return (
                    200,
                    json!({ "data": { "repository": { "id": "R_1" } } }).to_string(),
                );
            }
            return (200, json!({ "data": {} }).to_string());
        }
        if p.starts_with("/upload") {
            return (201, "{}".to_string());
        }
        match (m, p) {
            ("GET", "/api/user") => (200, json!({ "login": "tester" }).to_string()),
            ("GET", "/api/repos/acme/app/dependabot/alerts") => (200, json!([{
                "number": 12, "state": "open", "dependency": { "package": { "ecosystem": "npm", "name": "lodash" }, "manifest_path": "package-lock.json", "scope": "runtime" },
                "security_advisory": { "ghsa_id": "GHSA-xxxx", "cve_id": "CVE-2026-0001", "summary": "Prototype pollution", "description": "Prototype pollution in lodash" },
                "security_vulnerability": { "severity": "high", "vulnerable_version_range": "< 4.17.21", "first_patched_version": { "identifier": "4.17.21" } },
                "url": "https://api.github.com/repos/acme/app/dependabot/alerts/12", "html_url": "https://github.com/acme/app/security/dependabot/12",
                "created_at": "2026-01-01T00:00:00Z", "updated_at": "2026-01-02T00:00:00Z", "assignees": [{ "login": "alice" }]
            }]).to_string()),
            ("GET", "/api/repos/acme/app/dependabot/alerts/12") => (200, json!({ "number": 12, "state": "open", "html_url": "https://github.com/acme/app/security/dependabot/12" }).to_string()),
            ("PATCH", "/api/repos/acme/app/dependabot/alerts/12") => (200, json!({ "number": 12, "state": "dismissed", "dismissed_reason": "not_used", "dismissed_comment": "not used", "dismissed_by": { "login": "alice" }, "assignees": [] }).to_string()),
            ("GET", "/api/repos/acme/app/vulnerability-alerts") => (204, "".to_string()),
            ("PUT", "/api/repos/acme/app/vulnerability-alerts") => (204, "".to_string()),
            ("DELETE", "/api/repos/acme/app/vulnerability-alerts") => (204, "".to_string()),
            ("GET", "/api/repos/acme/app/automated-security-fixes") => (200, json!({ "enabled": true, "paused": false }).to_string()),
            ("PUT", "/api/repos/acme/app/automated-security-fixes") => (204, "".to_string()),
            ("DELETE", "/api/repos/acme/app/automated-security-fixes") => (204, "".to_string()),
            ("GET", "/api/repos/acme/app/dependabot/secrets") => (200, json!({ "total_count": 1, "secrets": [{ "name": "DOCKER_TOKEN", "created_at": "2026-01-01T00:00:00Z", "updated_at": "2026-01-02T00:00:00Z" }] }).to_string()),
            ("GET", "/api/repos/acme/app/dependabot/secrets/public-key") => (200, json!({ "key_id": "dependabot-kid", "key": public_key }).to_string()),
            ("PUT", "/api/repos/acme/app/dependabot/secrets/DOCKER_TOKEN") => (200, "{}".to_string()),
            ("DELETE", "/api/repos/acme/app/dependabot/secrets/DOCKER_TOKEN") => (200, "{}".to_string()),
            ("GET", "/api/repos/acme/app/pulls") => (200, json!([
                { "number": 55, "title": "Bump lodash from 4.17.20 to 4.17.21", "body": "Bumps", "state": "open", "draft": false, "user": { "login": "dependabot[bot]" }, "head": { "ref": "dependabot/npm_and_yarn/lodash-4.17.21" }, "base": { "ref": "main" }, "html_url": "https://github.com/acme/app/pull/55", "created_at": "2026-01-03T00:00:00Z", "updated_at": "2026-01-03T00:00:00Z" },
                { "number": 56, "title": "Normal PR", "body": "Normal", "state": "open", "draft": false, "user": { "login": "alice" }, "head": { "ref": "feat/x" }, "base": { "ref": "main" }, "html_url": "https://github.com/acme/app/pull/56" }
            ]).to_string()),
            ("POST", "/api/repos/acme/app/issues/55/comments") => (201, json!({ "id": 900, "body": "@dependabot rebase", "user": { "login": "tester" } }).to_string()),
            ("GET", "/api/repos/acme/app/code-scanning/alerts") => (200, json!([{
                "number": 7, "state": "open", "rule": { "id": "rust/unsafe", "description": "Unsafe code", "full_description": "Avoid unsafe", "security_severity_level": "high", "help": "Use safe", "help_uri": "https://docs" },
                "tool": { "name": "CodeQL", "version": "2.15" },
                "most_recent_instance": { "ref": "refs/heads/main", "message": { "text": "Unsafe block", "location": { "path": "src/lib.rs", "start_line": 10, "end_line": 12 } } },
                "html_url": "https://github.com/acme/app/security/code-scanning/7", "url": "https://api.github.com/repos/acme/app/code-scanning/alerts/7",
                "created_at": "2026-01-01T00:00:00Z", "updated_at": "2026-01-02T00:00:00Z"
            }]).to_string()),
            ("GET", "/api/repos/acme/app/code-scanning/alerts/7") => (200, json!({ "number": 7, "state": "open" }).to_string()),
            ("PATCH", "/api/repos/acme/app/code-scanning/alerts/7") => (200, json!({ "number": 7, "state": "dismissed", "dismissed_reason": "used in tests", "dismissed_comment": "intentional", "dismissed_by": { "login": "alice" } }).to_string()),
            ("GET", "/api/repos/acme/app/secret-scanning/alerts") => (200, json!([{
                "number": 3, "state": "open", "secret_type": "github_personal_access_token", "secret_type_display_name": "GitHub Personal Access Token", "secret": "ghp_xxx", "validity": "active", "publicly_leaked": false,
                "first_location": { "path": "config.env", "start_line": 2, "end_line": 2, "commit_sha": "abc123" },
                "html_url": "https://github.com/acme/app/security/secret-scanning/3", "created_at": "2026-01-01T00:00:00Z", "updated_at": "2026-01-02T00:00:00Z"
            }]).to_string()),
            ("GET", "/api/repos/acme/app/secret-scanning/alerts/3") => (200, json!({ "number": 3, "state": "open" }).to_string()),
            ("PATCH", "/api/repos/acme/app/secret-scanning/alerts/3") => (200, json!({ "number": 3, "state": "resolved", "resolution": "revoked", "resolution_comment": "token rotated" }).to_string()),
            ("GET", "/api/repos/acme/app/security-advisories") => (200, json!([{ "ghsa_id": "GHSA-repo-1", "cve_id": null, "summary": "Repo advisory", "description": "Desc", "severity": "medium", "state": "published", "html_url": "https://github.com/acme/app/security/advisories/GHSA-repo-1", "published_at": "2026-01-01T00:00:00Z", "vulnerabilities": [{ "package": { "ecosystem": "npm", "name": "foo" }, "vulnerable_version_range": "<1.0.0", "patched_versions": "1.0.0" }] }]).to_string()),
            ("POST", "/api/repos/acme/app/security-advisories") => (201, json!({ "ghsa_id": "GHSA-repo-2", "summary": "New advisory", "description": "New desc", "severity": "high", "state": "draft" }).to_string()),
            ("PATCH", "/api/repos/acme/app/security-advisories/GHSA-repo-1") => (200, json!({ "ghsa_id": "GHSA-repo-1", "summary": "Repo advisory updated", "severity": "critical", "state": "published" }).to_string()),
            ("POST", "/api/repos/acme/app/security-advisories/GHSA-repo-1/cve") => (202, json!({ "cve_id": "CVE-2026-1234" }).to_string()),
            ("GET", "/api/advisories") => (200, json!([{ "ghsa_id": "GHSA-global-1", "cve_id": "CVE-2026-9999", "summary": "Global advisory", "description": "Global desc", "severity": "low", "published_at": "2026-01-01T00:00:00Z", "html_url": "https://github.com/advisories/GHSA-global-1" }]).to_string()),
            ("GET", "/api/advisories/GHSA-global-1") => (200, json!({ "ghsa_id": "GHSA-global-1", "cve_id": "CVE-2026-9999", "summary": "Global advisory", "severity": "low" }).to_string()),
            ("GET", "/api/repos/acme/app/contents/.github/SECURITY.md") => (404, json!({ "message": "Not Found" }).to_string()),
            ("GET", "/api/repos/acme/app/contents/SECURITY.md") => (200, json!({ "name": "SECURITY.md", "path": "SECURITY.md", "sha": "secsha", "content": base64::engine::general_purpose::STANDARD.encode("# Security Policy\nReport vulns."), "html_url": "https://github.com/acme/app/blob/main/SECURITY.md" }).to_string()),
            ("PUT", "/api/repos/acme/app/contents/.github/SECURITY.md") => (201, json!({ "content": { "html_url": "https://github.com/acme/app/blob/main/.github/SECURITY.md" } }).to_string()),
            ("GET", "/api/repos/acme/app/private-vulnerability-reporting") => (200, json!({ "enabled": true }).to_string()),
            ("PUT", "/api/repos/acme/app/private-vulnerability-reporting") => (204, "".to_string()),
            ("DELETE", "/api/repos/acme/app/private-vulnerability-reporting") => (204, "".to_string()),
            ("GET", "/api/user/orgs") => (200, json!([{ "id": 1, "login": "acme", "name": "Acme Inc", "description": "Acme org", "html_url": "https://github.com/acme", "avatar_url": "https://a/acme", "type": "Organization" }]).to_string()),
            ("GET", "/api/orgs/acme") => (200, json!({ "id": 1, "login": "acme", "name": "Acme Inc", "description": "Acme org", "html_url": "https://github.com/acme", "email": "hello@acme.test" }).to_string()),
            ("GET", "/api/orgs/acme/members") => (200, json!([{ "id": 2, "login": "alice", "avatar_url": "https://a/alice", "html_url": "https://github.com/alice", "type": "User" }]).to_string()),
            ("GET", "/api/orgs/acme/outside_collaborators") => (200, json!([{ "id": 3, "login": "ext", "type": "User" }]).to_string()),
            ("POST", "/api/orgs/acme/invitations") => (201, json!({ "id": 44, "email": "new@acme.test", "role": "direct_member", "created_at": "2026-01-01T00:00:00Z" }).to_string()),
            ("DELETE", "/api/repos/acme/app/orgs/acme/members/bob") => (204, "".to_string()),
            ("DELETE", "/api/orgs/acme/members/bob") => (204, "".to_string()),
            ("PUT", "/api/orgs/acme/memberships/bob") => (200, json!({ "role": "admin", "state": "active" }).to_string()),
            ("GET", "/api/orgs/acme/teams") => (200, json!([{ "id": 10, "node_id": "T_10", "name": "Platform", "slug": "platform", "description": "Platform team", "privacy": "closed", "permission": "push", "html_url": "https://github.com/orgs/acme/teams/platform" }]).to_string()),
            ("GET", "/api/orgs/acme/teams/platform") => (200, json!({ "id": 10, "name": "Platform", "slug": "platform", "description": "Platform team", "privacy": "closed", "permission": "push" }).to_string()),
            ("POST", "/api/orgs/acme/teams") => (201, json!({ "id": 11, "name": "Apps", "slug": "apps", "description": "Apps team", "privacy": "closed" }).to_string()),
            ("PATCH", "/api/orgs/acme/teams/platform") => (200, json!({ "id": 10, "name": "Platform Updated", "slug": "platform", "description": "Updated" }).to_string()),
            ("DELETE", "/api/orgs/acme/teams/platform") => (204, "".to_string()),
            ("GET", "/api/orgs/acme/teams/platform/members") => (200, json!([{ "id": 2, "login": "alice", "type": "User" }]).to_string()),
            ("PUT", "/api/orgs/acme/teams/platform/memberships/alice") => (200, json!({ "role": "maintainer", "state": "active" }).to_string()),
            ("DELETE", "/api/orgs/acme/teams/platform/memberships/alice") => (204, "".to_string()),
            ("GET", "/api/orgs/acme/teams/platform/repos") => (200, json!([{ "id": 101, "name": "app", "full_name": "acme/app", "private": true, "html_url": "https://github.com/acme/app", "permissions": { "admin": false, "push": true, "pull": true } }]).to_string()),
            ("PUT", "/api/orgs/acme/teams/platform/repos/acme/app") => (204, "".to_string()),
            ("DELETE", "/api/orgs/acme/teams/platform/repos/acme/app") => (204, "".to_string()),
            ("GET", "/api/orgs/acme/custom-repository-roles") => (200, json!([{ "id": 5, "name": "Release Manager", "description": "Manage releases", "base_role": "member", "permissions": ["create_release", "edit_releases"], "organization": "acme" }]).to_string()),
            ("POST", "/api/orgs/acme/custom-repository-roles") => (201, json!({ "id": 6, "name": "Triage Plus", "description": "Triage", "base_role": "member", "permissions": ["manage_issues"] }).to_string()),
            ("PATCH", "/api/orgs/acme/custom-repository-roles/5") => (200, json!({ "id": 5, "name": "Release Manager 2", "base_role": "member", "permissions": ["create_release"] }).to_string()),
            ("DELETE", "/api/orgs/acme/custom-repository-roles/5") => (204, "".to_string()),
            ("GET", "/api/orgs/acme/audit-log") => (200, json!([{ "@timestamp": "2026-01-01T00:00:00Z", "action": "repo.create", "actor": "alice", "actor_ip": "1.2.3.4", "user": "bob", "repo": "acme/app", "org": "acme", "business": "acme-ent" }]).to_string()),
            ("GET", "/api/enterprises/acme-ent/audit-log") => (200, json!([{ "@timestamp": "2026-01-02T00:00:00Z", "action": "org.add_member", "actor": "admin" }]).to_string()),
            ("GET", "/api/orgs/acme/credential-authorizations") => (200, json!([{ "id": 21, "credential_id": "cred1", "credential_type": "ssh_key", "token_last_eight": "abcd1234", "credential_authorized_at": "2026-01-01T00:00:00Z", "user": { "login": "alice" }, "scopes": ["repo"] }]).to_string()),
            ("DELETE", "/api/orgs/acme/credential-authorizations/21") => (204, "".to_string()),
            ("GET", "/api/scim/v2/enterprises/acme-ent/Users") => (200, json!({ "schemas": ["urn:ietf:params:scim:api:messages:2.0:ListResponse"], "totalResults": 1, "startIndex": 1, "itemsPerPage": 1, "Resources": [{ "id": "scim-u1", "userName": "alice", "displayName": "Alice", "active": true, "externalId": "ext1", "emails": [{ "value": "alice@acme.test", "primary": true }] }] }).to_string()),
            ("POST", "/api/scim/v2/enterprises/acme-ent/Users") => (201, json!({ "id": "scim-u2", "userName": "bob", "displayName": "Bob", "active": true }).to_string()),
            ("PUT", "/api/scim/v2/enterprises/acme-ent/Users/scim-u1") => (200, json!({ "id": "scim-u1", "userName": "alice", "displayName": "Alice Updated", "active": false }).to_string()),
            ("DELETE", "/api/scim/v2/enterprises/acme-ent/Users/scim-u1") => (204, "".to_string()),
            ("GET", "/api/scim/v2/enterprises/acme-ent/Groups") => (200, json!({ "totalResults": 1, "startIndex": 1, "itemsPerPage": 1, "Resources": [{ "id": "scim-g1", "displayName": "Developers", "externalId": "g-ext", "members": [{ "value": "scim-u1", "display": "alice" }] }] }).to_string()),
            ("POST", "/api/scim/v2/enterprises/acme-ent/Groups") => (201, json!({ "id": "scim-g2", "displayName": "Admins", "members": [] }).to_string()),
            ("DELETE", "/api/scim/v2/enterprises/acme-ent/Groups/scim-g1") => (204, "".to_string()),
            ("GET", "/api/notifications") => (200, json!([{ "id": "777", "unread": true, "reason": "mention", "updated_at": "2026-01-04T00:00:00Z", "last_read_at": "2026-01-03T00:00:00Z", "repository": { "full_name": "acme/app", "html_url": "https://github.com/acme/app" }, "subject": { "title": "Fix bug", "type": "Issue", "url": "https://api.github.com/repos/acme/app/issues/42" } }]).to_string()),
            ("GET", "/api/notifications/threads/777") => (200, json!({ "id": "777", "unread": false, "reason": "mention", "updated_at": "2026-01-04T00:00:00Z", "repository": { "full_name": "acme/app" }, "subject": { "title": "Fix bug", "type": "Issue", "url": "https://api.github.com/repos/acme/app/issues/42" } }).to_string()),
            ("PATCH", "/api/notifications/threads/777") => (204, "".to_string()),
            ("DELETE", "/api/notifications/threads/777") => (204, "".to_string()),
            ("GET", "/api/notifications/threads/777/subscription") => (200, json!({ "subscribed": true, "ignored": false, "reason": "subscribed", "created_at": "2026-01-01T00:00:00Z" }).to_string()),
            ("PUT", "/api/notifications/threads/777/subscription") => (200, json!({ "subscribed": false, "ignored": true }).to_string()),
            ("PUT", "/api/notifications") => (200, "{}".to_string()),
            ("GET", "/api/gists") => (200, json!([{ "id": "g1", "description": "Snippet", "public": true, "html_url": "https://gist.github.com/g1", "created_at": "2026-01-01T00:00:00Z", "updated_at": "2026-01-02T00:00:00Z", "comments": 1, "owner": { "login": "alice" }, "files": { "hello.rs": { "filename": "hello.rs", "type": "text/plain", "language": "Rust", "raw_url": "https://gist/raw", "size": 12, "content": "fn main() {}" } } }]).to_string()),
            ("GET", "/api/users/alice/gists") => (200, json!([{ "id": "g1", "description": "Snippet", "public": true, "owner": { "login": "alice" }, "files": {} }]).to_string()),
            ("GET", "/api/gists/g1") => (200, json!({ "id": "g1", "description": "Snippet", "public": true, "owner": { "login": "alice" }, "files": { "hello.rs": { "filename": "hello.rs", "content": "fn main() {}" } } }).to_string()),
            ("POST", "/api/gists") => (201, json!({ "id": "g2", "description": "New gist", "public": true, "owner": { "login": "tester" }, "files": { "new.txt": { "filename": "new.txt", "content": "hi" } } }).to_string()),
            ("PATCH", "/api/gists/g1") => (200, json!({ "id": "g1", "description": "Updated", "public": true, "owner": { "login": "alice" }, "files": { "hello.rs": { "filename": "hello.rs", "content": "fn main() {}" } } }).to_string()),
            ("DELETE", "/api/gists/g1") => (204, "".to_string()),
            ("GET", "/api/gists/g1/comments") => (200, json!([{ "id": 301, "body": "Nice snippet", "user": { "login": "bob" }, "created_at": "2026-01-03T00:00:00Z" }]).to_string()),
            ("POST", "/api/gists/g1/comments") => (201, json!({ "id": 302, "body": "Thanks!", "user": { "login": "tester" }, "created_at": "2026-01-04T00:00:00Z" }).to_string()),
            ("PUT", "/api/gists/g1/star") => (204, "".to_string()),
            ("DELETE", "/api/gists/g1/star") => (204, "".to_string()),
            ("GET", "/api/orgs/acme/copilot/billing") => (200, json!({ "plan_type": "business", "seat_management_setting": "assign_selected", "public_code_suggestions": "block", "seat_breakdown": { "total": 5, "active_this_month": 4, "inactive_this_month": 1, "added_this_month": 2, "pending_cancellation": 0, "pending_invitation": 1 } }).to_string()),
            ("GET", "/api/orgs/acme/copilot/billing/seats") => (200, json!({ "total_seats": 1, "seats": [{ "created_at": "2026-01-01T00:00:00Z", "plan_type": "business", "last_activity_at": "2026-01-05T00:00:00Z", "last_activity_editor": "vscode", "assignee": { "login": "alice", "id": 2, "avatar_url": "https://a/alice", "type": "User" } }] }).to_string()),
            ("POST", "/api/orgs/acme/copilot/billing/selected_users") => (201, json!({ "seats_created": 1 }).to_string()),
            ("DELETE", "/api/orgs/acme/copilot/billing/selected_users") => (200, json!({ "seats_cancelled": 1 }).to_string()),
            ("GET", "/api/marketplace_listing/plans") => (200, json!([{ "id": 88, "name": "Pro App", "description": "Pro", "short_description": "Pro app", "price_model": "per_unit", "monthly_price_in_cents": 1000, "yearly_price_in_cents": 10000, "unit_name": "user", "bullets": ["Fast", "Secure"], "state": "published", "accounts_count": 3 }]).to_string()),
            ("GET", "/api/marketplace_listing/plans/88/accounts") => (200, json!([{ "id": 1, "login": "acme", "type": "Organization", "name": "Acme", "email": "billing@acme.test", "on_free_trial": false, "plan": { "id": 88, "name": "Pro App" } }]).to_string()),
            ("GET", "/api/orgs/acme/installations") => (200, json!({ "total_count": 1, "installations": [{ "id": 31, "app_id": 99, "app_slug": "atlas-ci", "target_type": "Organization", "repository_selection": "selected", "account": { "login": "acme", "type": "Organization" } }] }).to_string()),
            ("GET", "/api/user/installations") => (200, json!({ "total_count": 1, "installations": [{ "id": 31, "app_id": 99, "app_slug": "atlas-ci", "target_type": "Organization", "repository_selection": "selected", "account": { "login": "acme", "type": "Organization" } }] }).to_string()),
            ("GET", "/api/user/installations/31/repositories") => (200, json!({ "total_count": 1, "repositories": [{ "id": 101, "full_name": "acme/app", "name": "app", "private": true, "html_url": "https://github.com/acme/app" }] }).to_string()),
            ("PUT", "/api/user/installations/31/repositories/101") => (204, "".to_string()),
            ("DELETE", "/api/user/installations/31/repositories/101") => (204, "".to_string()),
            _ => (404, json!({ "message": format!("no mock route for {m} {}", req.path) }).to_string()),
        }
    });

    let (providers, _store) = make_providers("github-security-collab");
    let saved = providers.invoke("saveConfig", &json!({
        "kind": "github", "label": "GitHub", "baseUrl": server.url("/api"), "token": "ghp_security_test", "username": "tester"
    })).unwrap();
    let id = saved["id"].as_str().unwrap().to_string();
    let tested = providers
        .invoke("testConnection", &json!({ "id": id }))
        .unwrap();
    assert_eq!(tested["ok"], true, "test: {tested}");

    // Dependabot alerts, config, secrets, PR controls.
    let alerts = providers
        .invoke(
            "listDependabotAlerts",
            &json!({ "id": id, "repoFullName": "acme/app", "severity": "high" }),
        )
        .unwrap();
    assert_eq!(alerts["items"][0]["number"], 12);
    assert_eq!(alerts["items"][0]["dependencyName"], "lodash");
    assert_eq!(alerts["items"][0]["severity"], "high");
    assert_eq!(alerts["items"][0]["firstPatchedVersion"], "4.17.21");
    assert_eq!(alerts["items"][0]["assignees"], json!(["alice"]));
    let alert = providers
        .invoke(
            "getDependabotAlert",
            &json!({ "id": id, "repoFullName": "acme/app", "alertNumber": 12 }),
        )
        .unwrap();
    assert_eq!(alert["number"], 12);
    let dismissed = providers.invoke("updateDependabotAlert", &json!({
        "id": id, "repoFullName": "acme/app", "alertNumber": 12, "state": "dismissed", "dismissedReason": "not_used", "dismissedComment": "not used"
    })).unwrap();
    assert_eq!(dismissed["state"], "dismissed");
    let dismiss_req = server
        .requests_matching("PATCH", "/dependabot/alerts/12")
        .pop()
        .unwrap();
    assert_eq!(dismiss_req.json()["dismissed_reason"], "not_used");
    assert_eq!(dismiss_req.json()["dismissed_comment"], "not used");
    let cfg = providers
        .invoke(
            "getDependabotConfig",
            &json!({ "id": id, "repoFullName": "acme/app" }),
        )
        .unwrap();
    assert_eq!(cfg["alertsEnabled"], true);
    assert_eq!(cfg["securityUpdatesEnabled"], true);
    assert_eq!(cfg["securityUpdatesPaused"], false);
    let set_alerts = providers
        .invoke(
            "setDependabotAlerts",
            &json!({ "id": id, "repoFullName": "acme/app", "enabled": true }),
        )
        .unwrap();
    assert_eq!(set_alerts["alertsEnabled"], true);
    assert_eq!(
        server
            .requests_matching("PUT", "/vulnerability-alerts")
            .len(),
        1
    );
    let set_updates = providers
        .invoke(
            "setDependabotSecurityUpdates",
            &json!({ "id": id, "repoFullName": "acme/app", "enabled": false }),
        )
        .unwrap();
    assert_eq!(set_updates["securityUpdatesEnabled"], false);
    assert_eq!(
        server
            .requests_matching("DELETE", "/automated-security-fixes")
            .len(),
        1
    );
    let dsecrets = providers
        .invoke(
            "listDependabotSecrets",
            &json!({ "id": id, "repoFullName": "acme/app" }),
        )
        .unwrap();
    assert_eq!(dsecrets["items"][0]["name"], "DOCKER_TOKEN");
    let saved_ds = providers.invoke("saveDependabotSecret", &json!({ "id": id, "repoFullName": "acme/app", "name": "DOCKER_TOKEN", "value": "docker-pass" })).unwrap();
    assert_eq!(saved_ds["ok"], true);
    let ds_req = server
        .requests_matching("PUT", "/dependabot/secrets/DOCKER_TOKEN")
        .pop()
        .unwrap();
    assert_eq!(ds_req.json()["key_id"], "dependabot-kid");
    let ds_sealed = base64::engine::general_purpose::STANDARD
        .decode(ds_req.json()["encrypted_value"].as_str().unwrap())
        .unwrap();
    assert_eq!(ds_sealed.len(), "docker-pass".len() + 48);
    providers
        .invoke(
            "deleteDependabotSecret",
            &json!({ "id": id, "repoFullName": "acme/app", "name": "DOCKER_TOKEN" }),
        )
        .unwrap();
    assert_eq!(
        server
            .requests_matching("DELETE", "/dependabot/secrets/DOCKER_TOKEN")
            .len(),
        1
    );
    let pulls = providers
        .invoke(
            "listDependabotPulls",
            &json!({ "id": id, "repoFullName": "acme/app" }),
        )
        .unwrap();
    assert_eq!(pulls.as_array().unwrap().len(), 1, "pulls: {pulls}");
    assert_eq!(pulls[0]["number"], 55);
    assert_eq!(pulls[0]["author"], "dependabot[bot]");
    let cmd = providers
        .invoke(
            "dependabotPrCommand",
            &json!({ "id": id, "repoFullName": "acme/app", "number": 55, "command": "rebase" }),
        )
        .unwrap();
    assert_eq!(cmd["ok"], true);
    assert_eq!(
        server
            .requests_matching("POST", "/issues/55/comments")
            .pop()
            .unwrap()
            .json()["body"],
        "@dependabot rebase"
    );

    // Code scanning and secret scanning.
    let cs = providers
        .invoke(
            "listCodeScanningAlerts",
            &json!({ "id": id, "repoFullName": "acme/app", "state": "open" }),
        )
        .unwrap();
    assert_eq!(cs["items"][0]["number"], 7);
    assert_eq!(cs["items"][0]["ruleId"], "rust/unsafe");
    assert_eq!(cs["items"][0]["toolName"], "CodeQL");
    assert_eq!(cs["items"][0]["path"], "src/lib.rs");
    assert_eq!(cs["items"][0]["startLine"], 10);
    let cs_one = providers
        .invoke(
            "getCodeScanningAlert",
            &json!({ "id": id, "repoFullName": "acme/app", "alertNumber": 7 }),
        )
        .unwrap();
    assert_eq!(cs_one["number"], 7);
    let cs_upd = providers.invoke("updateCodeScanningAlert", &json!({ "id": id, "repoFullName": "acme/app", "alertNumber": 7, "state": "dismissed", "dismissedReason": "used in tests", "dismissedComment": "intentional" })).unwrap();
    assert_eq!(cs_upd["state"], "dismissed");
    assert_eq!(
        server
            .requests_matching("PATCH", "/code-scanning/alerts/7")
            .pop()
            .unwrap()
            .json()["dismissed_reason"],
        "used in tests"
    );
    let ss = providers
        .invoke(
            "listSecretScanningAlerts",
            &json!({ "id": id, "repoFullName": "acme/app" }),
        )
        .unwrap();
    assert_eq!(ss["items"][0]["number"], 3);
    assert_eq!(ss["items"][0]["secretType"], "github_personal_access_token");
    assert_eq!(ss["items"][0]["path"], "config.env");
    let ss_one = providers
        .invoke(
            "getSecretScanningAlert",
            &json!({ "id": id, "repoFullName": "acme/app", "alertNumber": 3 }),
        )
        .unwrap();
    assert_eq!(ss_one["number"], 3);
    let ss_upd = providers.invoke("updateSecretScanningAlert", &json!({ "id": id, "repoFullName": "acme/app", "alertNumber": 3, "state": "resolved", "resolution": "revoked", "resolutionComment": "token rotated" })).unwrap();
    assert_eq!(ss_upd["state"], "resolved");
    assert_eq!(
        server
            .requests_matching("PATCH", "/secret-scanning/alerts/3")
            .pop()
            .unwrap()
            .json()["resolution"],
        "revoked"
    );

    // Security advisories, policy, vulnerability reporting.
    let advisories = providers
        .invoke(
            "listRepositorySecurityAdvisories",
            &json!({ "id": id, "repoFullName": "acme/app" }),
        )
        .unwrap();
    assert_eq!(advisories["items"][0]["ghsaId"], "GHSA-repo-1");
    assert_eq!(
        advisories["items"][0]["vulnerabilities"][0]["packageName"],
        "foo"
    );
    let global_list = providers
        .invoke(
            "listGlobalSecurityAdvisories",
            &json!({ "id": id, "severity": "low" }),
        )
        .unwrap();
    assert_eq!(global_list["items"][0]["ghsaId"], "GHSA-global-1");
    let global_one = providers
        .invoke(
            "getGlobalSecurityAdvisory",
            &json!({ "id": id, "ghsaId": "GHSA-global-1" }),
        )
        .unwrap();
    assert_eq!(global_one["cveId"], "CVE-2026-9999");
    let created_adv = providers.invoke("createRepositorySecurityAdvisory", &json!({
        "id": id, "repoFullName": "acme/app", "summary": "New advisory", "description": "New desc", "severity": "high",
        "cweIds": ["CWE-79"], "vulnerabilities": [{ "package": { "ecosystem": "npm", "name": "bar" }, "vulnerableVersionRange": "< 2.0.0", "patchedVersions": "2.0.0" }]
    })).unwrap();
    assert_eq!(created_adv["ghsaId"], "GHSA-repo-2");
    let adv_req = server
        .requests_matching("POST", "/security-advisories")
        .pop()
        .unwrap();
    assert_eq!(adv_req.json()["severity"], "high");
    assert_eq!(
        adv_req.json()["vulnerabilities"][0]["package"]["name"],
        "bar"
    );
    let upd_adv = providers.invoke("updateRepositorySecurityAdvisory", &json!({
        "id": id, "repoFullName": "acme/app", "ghsaId": "GHSA-repo-1", "summary": "Repo advisory updated", "severity": "critical", "state": "published"
    })).unwrap();
    assert_eq!(upd_adv["severity"], "critical");
    let cve_req = providers
        .invoke(
            "requestRepositorySecurityAdvisoryCve",
            &json!({ "id": id, "repoFullName": "acme/app", "ghsaId": "GHSA-repo-1" }),
        )
        .unwrap();
    assert_eq!(cve_req["cveId"], "CVE-2026-1234");
    let policy = providers
        .invoke(
            "getSecurityPolicy",
            &json!({ "id": id, "repoFullName": "acme/app" }),
        )
        .unwrap();
    assert_eq!(policy["exists"], true);
    assert_eq!(policy["path"], "SECURITY.md");
    assert!(policy["content"].as_str().unwrap().contains("Report vulns"));
    let saved_policy = providers.invoke("saveSecurityPolicy", &json!({
        "id": id, "repoFullName": "acme/app", "path": ".github/SECURITY.md", "content": "# Security\nContact security@acme.test"
    })).unwrap();
    assert_eq!(saved_policy["path"], ".github/SECURITY.md");
    let policy_req = server
        .requests_matching("PUT", "/contents/.github/SECURITY.md")
        .pop()
        .unwrap();
    assert!(String::from_utf8(
        base64::engine::general_purpose::STANDARD
            .decode(policy_req.json()["content"].as_str().unwrap())
            .unwrap()
    )
    .unwrap()
    .contains("security@acme.test"));
    let vr = providers
        .invoke(
            "getVulnerabilityReporting",
            &json!({ "id": id, "repoFullName": "acme/app" }),
        )
        .unwrap();
    assert_eq!(vr["enabled"], true);
    let vr_set = providers
        .invoke(
            "setVulnerabilityReporting",
            &json!({ "id": id, "repoFullName": "acme/app", "enabled": false }),
        )
        .unwrap();
    assert_eq!(vr_set["enabled"], false);
    assert_eq!(
        server
            .requests_matching("DELETE", "/private-vulnerability-reporting")
            .len(),
        1
    );

    // Organizations, members, teams, roles, audit and SSO/SCIM.
    let orgs = providers
        .invoke("listOrganizations", &json!({ "id": id }))
        .unwrap();
    assert_eq!(orgs["items"][0]["login"], "acme");
    let org = providers
        .invoke("getOrganization", &json!({ "id": id, "org": "acme" }))
        .unwrap();
    assert_eq!(org["name"], "Acme Inc");
    let members = providers
        .invoke("listOrgMembers", &json!({ "id": id, "org": "acme" }))
        .unwrap();
    assert_eq!(members["items"][0]["login"], "alice");
    let outside = providers
        .invoke(
            "listOrgOutsideCollaborators",
            &json!({ "id": id, "org": "acme" }),
        )
        .unwrap();
    assert_eq!(outside["items"][0]["login"], "ext");
    let invite = providers.invoke("inviteOrgMember", &json!({ "id": id, "org": "acme", "email": "new@acme.test", "role": "direct_member", "teamIds": [10] })).unwrap();
    assert_eq!(invite["id"], "44");
    let invite_req = server
        .requests_matching("POST", "/orgs/acme/invitations")
        .pop()
        .unwrap();
    assert_eq!(invite_req.json()["team_ids"], json!([10]));
    let role = providers
        .invoke(
            "setOrgMemberRole",
            &json!({ "id": id, "org": "acme", "username": "bob", "role": "admin" }),
        )
        .unwrap();
    assert_eq!(role["role"], "admin");
    assert_eq!(
        server
            .requests_matching("PUT", "/orgs/acme/memberships/bob")
            .pop()
            .unwrap()
            .json()["role"],
        "admin"
    );
    providers
        .invoke(
            "removeOrgMember",
            &json!({ "id": id, "org": "acme", "username": "bob" }),
        )
        .unwrap();
    assert!(server
        .requests_matching("DELETE", "/orgs/acme/members/bob")
        .iter()
        .any(|r| r.path == "/api/orgs/acme/members/bob"));

    let teams = providers
        .invoke("listOrganizationTeams", &json!({ "id": id, "org": "acme" }))
        .unwrap();
    assert_eq!(teams["items"][0]["slug"], "platform");
    let team = providers
        .invoke(
            "getOrganizationTeam",
            &json!({ "id": id, "org": "acme", "teamSlug": "platform" }),
        )
        .unwrap();
    assert_eq!(team["name"], "Platform");
    let created_team = providers.invoke("createOrganizationTeam", &json!({ "id": id, "org": "acme", "name": "Apps", "description": "Apps team", "privacy": "closed" })).unwrap();
    assert_eq!(created_team["slug"], "apps");
    let updated_team = providers.invoke("updateOrganizationTeam", &json!({ "id": id, "org": "acme", "teamSlug": "platform", "name": "Platform Updated", "description": "Updated" })).unwrap();
    assert_eq!(updated_team["name"], "Platform Updated");
    let tm = providers
        .invoke(
            "listTeamMembers",
            &json!({ "id": id, "org": "acme", "teamSlug": "platform" }),
        )
        .unwrap();
    assert_eq!(tm["items"][0]["login"], "alice");
    let add_tm = providers.invoke("addTeamMember", &json!({ "id": id, "org": "acme", "teamSlug": "platform", "username": "alice", "role": "maintainer" })).unwrap();
    assert_eq!(add_tm["role"], "maintainer");
    providers
        .invoke(
            "removeTeamMember",
            &json!({ "id": id, "org": "acme", "teamSlug": "platform", "username": "alice" }),
        )
        .unwrap();
    assert_eq!(
        server
            .requests_matching("DELETE", "/teams/platform/memberships/alice")
            .len(),
        1
    );
    let trepos = providers
        .invoke(
            "listTeamRepos",
            &json!({ "id": id, "org": "acme", "teamSlug": "platform" }),
        )
        .unwrap();
    assert_eq!(trepos["items"][0]["fullName"], "acme/app");
    providers.invoke("addTeamRepo", &json!({ "id": id, "org": "acme", "teamSlug": "platform", "owner": "acme", "repo": "app", "permission": "push" })).unwrap();
    let add_repo_req = server
        .requests_matching("PUT", "/teams/platform/repos/acme/app")
        .pop()
        .unwrap();
    assert_eq!(add_repo_req.json()["permission"], "push");
    providers.invoke("removeTeamRepo", &json!({ "id": id, "org": "acme", "teamSlug": "platform", "owner": "acme", "repo": "app" })).unwrap();
    providers
        .invoke(
            "deleteOrganizationTeam",
            &json!({ "id": id, "org": "acme", "teamSlug": "platform" }),
        )
        .unwrap();
    assert_eq!(
        server
            .requests_matching("DELETE", "/orgs/acme/teams/platform")
            .iter()
            .filter(|r| r.path.ends_with("/orgs/acme/teams/platform"))
            .count(),
        1
    );

    let roles = providers
        .invoke(
            "listCustomRepositoryRoles",
            &json!({ "id": id, "org": "acme" }),
        )
        .unwrap();
    assert_eq!(roles["items"][0]["name"], "Release Manager");
    let created_role = providers.invoke("createCustomRepositoryRole", &json!({ "id": id, "org": "acme", "name": "Triage Plus", "description": "Triage", "baseRole": "member", "permissions": ["manage_issues"] })).unwrap();
    assert_eq!(created_role["id"], "6");
    let updated_role = providers.invoke("updateCustomRepositoryRole", &json!({ "id": id, "org": "acme", "roleId": 5, "name": "Release Manager 2", "permissions": ["create_release"] })).unwrap();
    assert_eq!(updated_role["name"], "Release Manager 2");
    providers
        .invoke(
            "deleteCustomRepositoryRole",
            &json!({ "id": id, "org": "acme", "roleId": 5 }),
        )
        .unwrap();
    assert_eq!(
        server
            .requests_matching("DELETE", "/custom-repository-roles/5")
            .len(),
        1
    );

    let audit = providers
        .invoke(
            "listOrgAuditLog",
            &json!({ "id": id, "org": "acme", "phrase": "repo", "perPage": 10 }),
        )
        .unwrap();
    assert_eq!(audit["items"][0]["action"], "repo.create");
    assert_eq!(audit["items"][0]["actor"], "alice");
    assert_eq!(audit["items"][0]["raw"]["repo"], "acme/app");
    let ent_audit = providers
        .invoke(
            "listEnterpriseAuditLog",
            &json!({ "id": id, "enterprise": "acme-ent", "action": "org" }),
        )
        .unwrap();
    assert_eq!(ent_audit["items"][0]["action"], "org.add_member");
    let creds = providers
        .invoke(
            "listOrgCredentialAuthorizations",
            &json!({ "id": id, "org": "acme" }),
        )
        .unwrap();
    assert_eq!(creds["items"][0]["userLogin"], "alice");
    assert_eq!(creds["items"][0]["credentialType"], "ssh_key");
    providers
        .invoke(
            "removeOrgCredentialAuthorization",
            &json!({ "id": id, "org": "acme", "credentialId": 21 }),
        )
        .unwrap();
    assert_eq!(
        server
            .requests_matching("DELETE", "/credential-authorizations/21")
            .len(),
        1
    );

    let scim_users = providers
        .invoke(
            "listScimUsers",
            &json!({ "id": id, "enterprise": "acme-ent", "filter": "userName eq \"alice\"" }),
        )
        .unwrap();
    assert_eq!(scim_users["items"][0]["userName"], "alice");
    assert_eq!(scim_users["items"][0]["active"], true);
    let scim_new = providers.invoke("createScimUser", &json!({ "id": id, "enterprise": "acme-ent", "userName": "bob", "displayName": "Bob", "emails": [{ "value": "bob@acme.test" }] })).unwrap();
    assert_eq!(scim_new["id"], "scim-u2");
    let scim_upd = providers.invoke("updateScimUser", &json!({ "id": id, "enterprise": "acme-ent", "scimUserId": "scim-u1", "displayName": "Alice Updated", "active": false })).unwrap();
    assert_eq!(scim_upd["active"], false);
    providers
        .invoke(
            "deleteScimUser",
            &json!({ "id": id, "enterprise": "acme-ent", "scimUserId": "scim-u1" }),
        )
        .unwrap();
    assert_eq!(
        server
            .requests_matching("DELETE", "/scim/v2/enterprises/acme-ent/Users/scim-u1")
            .len(),
        1
    );
    let scim_groups = providers
        .invoke(
            "listScimGroups",
            &json!({ "id": id, "enterprise": "acme-ent" }),
        )
        .unwrap();
    assert_eq!(scim_groups["items"][0]["displayName"], "Developers");
    let scim_group = providers.invoke("createScimGroup", &json!({ "id": id, "enterprise": "acme-ent", "displayName": "Admins", "members": [{ "value": "scim-u1" }] })).unwrap();
    assert_eq!(scim_group["id"], "scim-g2");
    providers
        .invoke(
            "deleteScimGroup",
            &json!({ "id": id, "enterprise": "acme-ent", "scimGroupId": "scim-g1" }),
        )
        .unwrap();
    assert_eq!(
        server
            .requests_matching("DELETE", "/scim/v2/enterprises/acme-ent/Groups/scim-g1")
            .len(),
        1
    );

    // Notifications inbox.
    let notifications = providers.invoke("listNotifications", &json!({ "id": id, "all": true, "participating": true, "since": "2026-01-01T00:00:00Z" })).unwrap();
    assert_eq!(notifications["items"][0]["threadId"], "777");
    assert_eq!(notifications["items"][0]["title"], "Fix bug");
    assert_eq!(notifications["items"][0]["reason"], "mention");
    assert_eq!(
        notifications["items"][0]["url"],
        "https://github.com/acme/app/issues/42"
    );
    let notify_req = server
        .requests_matching("GET", "/notifications")
        .pop()
        .unwrap();
    assert!(notify_req.path.contains("participating=true") && notify_req.path.contains("since="));
    let thread = providers
        .invoke(
            "getNotificationThread",
            &json!({ "id": id, "threadId": "777" }),
        )
        .unwrap();
    assert_eq!(thread["unread"], false);
    let read = providers
        .invoke(
            "setNotificationThreadReadState",
            &json!({ "id": id, "threadId": "777", "read": true }),
        )
        .unwrap();
    assert_eq!(read["read"], true);
    providers
        .invoke(
            "setNotificationThreadReadState",
            &json!({ "id": id, "threadId": "777", "read": false }),
        )
        .unwrap();
    assert_eq!(
        server
            .requests_matching("PATCH", "/notifications/threads/777")
            .len(),
        2
    );
    providers
        .invoke(
            "markNotificationThreadDone",
            &json!({ "id": id, "threadId": "777" }),
        )
        .unwrap();
    assert_eq!(
        server
            .requests_matching("DELETE", "/notifications/threads/777")
            .len(),
        1
    );
    let sub = providers
        .invoke(
            "getNotificationThreadSubscription",
            &json!({ "id": id, "threadId": "777" }),
        )
        .unwrap();
    assert_eq!(sub["subscribed"], true);
    assert_eq!(sub["ignored"], false);
    let sub_set = providers
        .invoke(
            "setNotificationThreadSubscription",
            &json!({ "id": id, "threadId": "777", "ignored": true }),
        )
        .unwrap();
    assert_eq!(sub_set["ignored"], true);
    providers
        .invoke("markNotificationsRead", &json!({ "id": id }))
        .unwrap();
    assert!(!server.requests_matching("PUT", "/notifications").is_empty());

    // Discussions.
    let categories = providers
        .invoke(
            "listDiscussionCategories",
            &json!({ "id": id, "repoFullName": "acme/app" }),
        )
        .unwrap();
    assert_eq!(categories[1]["name"], "Q&A");
    assert_eq!(categories[1]["isAnswerable"], true);
    let discussions = providers
        .invoke(
            "listDiscussions",
            &json!({ "id": id, "repoFullName": "acme/app" }),
        )
        .unwrap();
    assert_eq!(discussions["items"][0]["number"], 1);
    assert_eq!(discussions["items"][0]["categoryName"], "Q&A");
    assert_eq!(discussions["items"][0]["commentsCount"], 2);
    let discussion = providers
        .invoke(
            "getDiscussion",
            &json!({ "id": id, "repoFullName": "acme/app", "discussionNumber": 1 }),
        )
        .unwrap();
    assert_eq!(discussion["title"], "Welcome");
    assert_eq!(discussion["comments"].as_array().unwrap().len(), 2);
    assert_eq!(discussion["answerAuthor"], "bob");
    let created_disc = providers.invoke("createDiscussion", &json!({ "id": id, "repoFullName": "acme/app", "title": "New discussion", "body": "Body", "categoryId": "DC_1" })).unwrap();
    assert_eq!(created_disc["number"], 2);
    let updated_disc = providers.invoke("updateDiscussion", &json!({ "id": id, "repoFullName": "acme/app", "discussionId": "D_1", "title": "Updated title", "body": "Updated body", "categoryId": "DC_2" })).unwrap();
    assert_eq!(updated_disc["title"], "Updated title");
    let reply = providers.invoke("replyDiscussion", &json!({ "id": id, "repoFullName": "acme/app", "discussionNumber": 1, "body": "A reply" })).unwrap();
    assert_eq!(reply["id"], "DCC_3");
    let upd_comment = providers.invoke("updateDiscussionComment", &json!({ "id": id, "repoFullName": "acme/app", "commentId": "DCC_1", "body": "Updated comment" })).unwrap();
    assert_eq!(upd_comment["body"], "Updated comment");
    providers
        .invoke(
            "deleteDiscussionComment",
            &json!({ "id": id, "repoFullName": "acme/app", "commentId": "DCC_1" }),
        )
        .unwrap();
    let lock = providers
        .invoke(
            "setDiscussionLocked",
            &json!({ "id": id, "repoFullName": "acme/app", "discussionId": "D_1", "locked": true }),
        )
        .unwrap();
    assert_eq!(lock["locked"], true);
    let mark = providers
        .invoke(
            "markDiscussionCommentAsAnswer",
            &json!({ "id": id, "repoFullName": "acme/app", "commentId": "DCC_2" }),
        )
        .unwrap();
    assert_eq!(mark["ok"], true);
    let unmark = providers
        .invoke(
            "unmarkDiscussionCommentAsAnswer",
            &json!({ "id": id, "repoFullName": "acme/app", "commentId": "DCC_2" }),
        )
        .unwrap();
    assert_eq!(unmark["ok"], true);
    providers
        .invoke(
            "deleteDiscussion",
            &json!({ "id": id, "repoFullName": "acme/app", "discussionId": "D_1" }),
        )
        .unwrap();
    assert!(server
        .requests_matching("POST", "/api/graphql")
        .iter()
        .any(|r| r.json()["query"]
            .as_str()
            .unwrap_or("")
            .contains("deleteDiscussion")));

    // Wiki via real local git bare repository (remoteUrl override).
    let stamp = format!(
        "{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    );
    let base = std::env::temp_dir().join(format!("atlasgit-wiki-test-{stamp}"));
    let bare = base.join("app.wiki.git");
    let work = base.join("seed");
    std::fs::create_dir_all(&base).unwrap();
    git(&["init", "--bare", bare.to_str().unwrap()]);
    git(&["clone", bare.to_str().unwrap(), work.to_str().unwrap()]);
    git(&["-C", work.to_str().unwrap(), "config", "user.name", "Test"]);
    git(&[
        "-C",
        work.to_str().unwrap(),
        "config",
        "user.email",
        "test@example.test",
    ]);
    std::fs::write(work.join("Home.md"), "Welcome to the wiki").unwrap();
    git(&["-C", work.to_str().unwrap(), "add", "Home.md"]);
    git(&["-C", work.to_str().unwrap(), "commit", "-m", "Initial wiki"]);
    git(&["-C", work.to_str().unwrap(), "push"]);
    let wiki_url = bare.to_str().unwrap().to_string();
    let wiki_pages = providers
        .invoke(
            "listWikiPages",
            &json!({ "id": id, "repoFullName": "acme/app", "remoteUrl": wiki_url }),
        )
        .unwrap();
    assert_eq!(wiki_pages.as_array().unwrap().len(), 1);
    assert_eq!(wiki_pages[0]["title"], "Home");
    let home = providers.invoke("getWikiPage", &json!({ "id": id, "repoFullName": "acme/app", "title": "Home", "remoteUrl": wiki_url })).unwrap();
    assert_eq!(home["content"], "Welcome to the wiki");
    let saved_wiki = providers.invoke("saveWikiPage", &json!({ "id": id, "repoFullName": "acme/app", "title": "Guide/Setup", "content": "# Setup", "remoteUrl": wiki_url })).unwrap();
    assert_eq!(saved_wiki["content"], "# Setup");
    let wiki_pages2 = providers
        .invoke(
            "listWikiPages",
            &json!({ "id": id, "repoFullName": "acme/app", "remoteUrl": wiki_url }),
        )
        .unwrap();
    assert!(wiki_pages2
        .as_array()
        .unwrap()
        .iter()
        .any(|p| p["title"] == "Guide/Setup"));
    let guide = providers.invoke("getWikiPage", &json!({ "id": id, "repoFullName": "acme/app", "title": "Guide/Setup", "remoteUrl": wiki_url })).unwrap();
    assert_eq!(guide["content"], "# Setup");
    providers.invoke("deleteWikiPage", &json!({ "id": id, "repoFullName": "acme/app", "title": "Guide/Setup", "remoteUrl": wiki_url })).unwrap();
    let wiki_pages3 = providers
        .invoke(
            "listWikiPages",
            &json!({ "id": id, "repoFullName": "acme/app", "remoteUrl": wiki_url }),
        )
        .unwrap();
    assert_eq!(wiki_pages3.as_array().unwrap().len(), 1);
    let _ = std::fs::remove_dir_all(&base);

    // Gists.
    let gists = providers.invoke("listGists", &json!({ "id": id })).unwrap();
    assert_eq!(gists["items"][0]["id"], "g1");
    assert_eq!(gists["items"][0]["files"][0]["filename"], "hello.rs");
    let user_gists = providers
        .invoke("listGists", &json!({ "id": id, "username": "alice" }))
        .unwrap();
    assert_eq!(user_gists["items"][0]["id"], "g1");
    let gist = providers
        .invoke("getGist", &json!({ "id": id, "gistId": "g1" }))
        .unwrap();
    assert_eq!(gist["files"][0]["content"], "fn main() {}");
    let created_gist = providers.invoke("createGist", &json!({ "id": id, "description": "New gist", "public": true, "files": { "new.txt": { "content": "hi" } } })).unwrap();
    assert_eq!(created_gist["id"], "g2");
    let updated_gist = providers.invoke("updateGist", &json!({ "id": id, "gistId": "g1", "description": "Updated", "files": { "hello.rs": { "content": "fn main() { println!(); }" } } })).unwrap();
    assert_eq!(updated_gist["description"], "Updated");
    let gist_comments = providers
        .invoke("listGistComments", &json!({ "id": id, "gistId": "g1" }))
        .unwrap();
    assert_eq!(gist_comments["items"][0]["author"], "bob");
    let gist_comment = providers
        .invoke(
            "createGistComment",
            &json!({ "id": id, "gistId": "g1", "body": "Thanks!" }),
        )
        .unwrap();
    assert_eq!(gist_comment["body"], "Thanks!");
    let star = providers
        .invoke(
            "starGist",
            &json!({ "id": id, "gistId": "g1", "starred": true }),
        )
        .unwrap();
    assert_eq!(star["starred"], true);
    providers
        .invoke(
            "starGist",
            &json!({ "id": id, "gistId": "g1", "starred": false }),
        )
        .unwrap();
    assert_eq!(
        server.requests_matching("DELETE", "/gists/g1/star").len(),
        1
    );
    providers
        .invoke("deleteGist", &json!({ "id": id, "gistId": "g1" }))
        .unwrap();
    assert_eq!(
        server
            .requests_matching("DELETE", "/gists/g1")
            .iter()
            .filter(|r| r.path == "/api/gists/g1")
            .count(),
        1
    );

    // Sponsors, Copilot, Marketplace and GitHub Apps.
    let sponsors = providers
        .invoke("listSponsors", &json!({ "id": id, "username": "alice" }))
        .unwrap();
    assert_eq!(sponsors["totalCount"], 1);
    assert_eq!(sponsors["sponsorships"][0]["sponsorLogin"], "sponsor1");
    assert_eq!(sponsors["sponsorships"][0]["tierName"], "Gold");
    assert_eq!(sponsors["monthlyTotalCents"], 2000);
    let copilot = providers
        .invoke("getCopilotBilling", &json!({ "id": id, "org": "acme" }))
        .unwrap();
    assert_eq!(copilot["planType"], "business");
    assert_eq!(copilot["seatBreakdown"]["total"], 5);
    assert_eq!(copilot["seatBreakdown"]["activeThisMonth"], 4);
    let seats = providers
        .invoke("listCopilotSeats", &json!({ "id": id, "org": "acme" }))
        .unwrap();
    assert_eq!(seats["total"], 1);
    assert_eq!(seats["items"][0]["assigneeLogin"], "alice");
    assert_eq!(seats["items"][0]["lastActivityEditor"], "vscode");
    let added = providers
        .invoke(
            "addCopilotSeats",
            &json!({ "id": id, "org": "acme", "usernames": ["bob"] }),
        )
        .unwrap();
    assert_eq!(added["seatsCreated"], 1);
    assert_eq!(
        server
            .requests_matching("POST", "/copilot/billing/selected_users")
            .pop()
            .unwrap()
            .json()["selected_usernames"],
        json!(["bob"])
    );
    let removed = providers
        .invoke(
            "removeCopilotSeats",
            &json!({ "id": id, "org": "acme", "usernames": ["bob"] }),
        )
        .unwrap();
    assert_eq!(removed["seatsCancelled"], 1);
    let plans = providers
        .invoke("listMarketplacePlans", &json!({ "id": id }))
        .unwrap();
    assert_eq!(plans["items"][0]["name"], "Pro App");
    assert_eq!(plans["items"][0]["monthlyPriceInCents"], 1000);
    let accounts = providers
        .invoke(
            "listMarketplacePlanAccounts",
            &json!({ "id": id, "planId": 88 }),
        )
        .unwrap();
    assert_eq!(accounts["items"][0]["login"], "acme");
    assert_eq!(accounts["items"][0]["plan"]["name"], "Pro App");
    let org_inst = providers
        .invoke(
            "listOrgGithubAppInstallations",
            &json!({ "id": id, "org": "acme" }),
        )
        .unwrap();
    assert_eq!(org_inst[0]["appSlug"], "atlas-ci");
    let user_inst = providers
        .invoke("listUserGithubAppInstallations", &json!({ "id": id }))
        .unwrap();
    assert_eq!(user_inst[0]["id"], "31");
    let inst_repos = providers
        .invoke(
            "listInstallationRepos",
            &json!({ "id": id, "installationId": 31 }),
        )
        .unwrap();
    assert_eq!(inst_repos["items"][0]["fullName"], "acme/app");
    providers
        .invoke(
            "updateInstallationRepo",
            &json!({ "id": id, "installationId": 31, "repositoryId": 101, "add": true }),
        )
        .unwrap();
    providers
        .invoke(
            "updateInstallationRepo",
            &json!({ "id": id, "installationId": 31, "repositoryId": 101, "add": false }),
        )
        .unwrap();
    assert_eq!(
        server
            .requests_matching("DELETE", "/user/installations/31/repositories/101")
            .len(),
        1
    );

    // Projects v2 views, boards, items, fields, automation workflows.
    let projects = providers
        .invoke(
            "listProjects",
            &json!({ "id": id, "owner": "acme", "ownerType": "org" }),
        )
        .unwrap();
    assert_eq!(projects["items"][0]["id"], "PVT_1");
    assert_eq!(projects["items"][0]["title"], "Roadmap");
    assert_eq!(projects["items"][0]["views"][0]["name"], "Board");
    let project = providers
        .invoke("getProject", &json!({ "id": id, "projectId": "PVT_1" }))
        .unwrap();
    assert_eq!(project["fields"][0]["name"], "Status");
    assert_eq!(project["fields"][0]["options"][1]["name"], "Done");
    let items = providers
        .invoke(
            "listProjectItems",
            &json!({ "id": id, "projectId": "PVT_1" }),
        )
        .unwrap();
    assert_eq!(items["items"][0]["id"], "PVTI_1");
    assert_eq!(items["items"][0]["contentType"], "Issue");
    assert_eq!(items["items"][0]["number"], 42);
    assert_eq!(items["items"][0]["fieldValues"]["Status"], "Todo");
    assert_eq!(items["items"][0]["fieldValues"]["Estimate"], 3);
    let added_item = providers
        .invoke(
            "addProjectItem",
            &json!({ "id": id, "projectId": "PVT_1", "contentId": "I_9" }),
        )
        .unwrap();
    assert_eq!(added_item["itemId"], "PVTI_9");
    providers
        .invoke(
            "removeProjectItem",
            &json!({ "id": id, "projectId": "PVT_1", "itemId": "PVTI_9" }),
        )
        .unwrap();
    let created_proj = providers.invoke("createProject", &json!({ "id": id, "owner": "acme", "ownerType": "org", "title": "New project", "shortDescription": "Short" })).unwrap();
    assert_eq!(created_proj["id"], "PVT_2");
    let updated_proj = providers.invoke("updateProject", &json!({ "id": id, "projectId": "PVT_1", "title": "Roadmap v2", "shortDescription": "Updated", "public": true })).unwrap();
    assert_eq!(updated_proj["title"], "Roadmap v2");
    let field_set = providers.invoke("setProjectItemField", &json!({ "id": id, "projectId": "PVT_1", "itemId": "PVTI_1", "fieldId": "PVF_1", "valueType": "singleSelectOptionId", "value": "OPT_2" })).unwrap();
    assert_eq!(field_set["ok"], true);
    let field_req = server
        .requests_matching("POST", "/api/graphql")
        .into_iter()
        .rev()
        .find(|r| {
            r.json()["query"]
                .as_str()
                .unwrap_or("")
                .contains("updateProjectV2ItemFieldValue")
        })
        .unwrap();
    assert_eq!(
        field_req.json()["variables"]["value"],
        json!({ "singleSelectOptionId": "OPT_2" })
    );
    providers
        .invoke(
            "clearProjectItemField",
            &json!({ "id": id, "projectId": "PVT_1", "itemId": "PVTI_1", "fieldId": "PVF_1" }),
        )
        .unwrap();
    let views = providers
        .invoke(
            "listProjectViews",
            &json!({ "id": id, "projectId": "PVT_1" }),
        )
        .unwrap();
    assert_eq!(views["items"][0]["layout"], "BOARD");
    let created_view = providers.invoke("createProjectView", &json!({ "id": id, "projectId": "PVT_1", "name": "Board 2", "layout": "BOARD", "filter": "is:open" })).unwrap();
    assert_eq!(created_view["name"], "Board 2");
    let updated_view = providers.invoke("updateProjectView", &json!({ "id": id, "viewId": "PV_VIEW2", "name": "Board 2", "layout": "TABLE", "filter": "is:open" })).unwrap();
    assert_eq!(updated_view["id"], "PV_VIEW2");
    providers
        .invoke(
            "deleteProjectView",
            &json!({ "id": id, "viewId": "PV_VIEW2" }),
        )
        .unwrap();
    assert_eq!(
        server
            .requests_matching("POST", "/api/graphql")
            .iter()
            .filter(|r| r.json()["query"]
                .as_str()
                .unwrap_or("")
                .contains("deleteProjectV2View"))
            .count(),
        1
    );
    let workflows = providers
        .invoke(
            "listProjectWorkflows",
            &json!({ "id": id, "projectId": "PVT_1" }),
        )
        .unwrap();
    assert_eq!(workflows["items"][0]["name"], "Item closed");
    assert_eq!(workflows["items"][0]["enabled"], true);
    providers
        .invoke(
            "deleteProjectWorkflow",
            &json!({ "id": id, "workflowId": "PWF_1" }),
        )
        .unwrap();
    assert!(server
        .requests_matching("POST", "/api/graphql")
        .iter()
        .any(|r| r.json()["query"]
            .as_str()
            .unwrap_or("")
            .contains("deleteProjectV2Workflow")));
    providers
        .invoke("deleteProject", &json!({ "id": id, "projectId": "PVT_2" }))
        .unwrap();
}
