use crate::git::engine::GitEngine;
use crate::services::{
    agents::AgentService, ai::AiService, gc::GcService, logger::Logger, providers::ProviderService,
    team::TeamService, updater::UpdaterService, vault::Vault,
};
use crate::store::Store;
use std::sync::{Arc, Mutex};
use tauri::AppHandle;

pub struct AppState {
    pub store: Arc<Mutex<Store>>,
    pub git: Arc<GitEngine>,
    pub logger: Arc<Logger>,
    pub ai: Arc<AiService>,
    pub providers: Arc<ProviderService>,
    pub agents: Arc<AgentService>,
    pub team: Arc<TeamService>,
    pub updater: Arc<UpdaterService>,
    pub gc: Arc<GcService>,
    pub vault: Vault,
    pub data_dir: String,
    pub logs_dir: String,
    pub launch_path: Mutex<Option<String>>,
    pub app: AppHandle,
}
