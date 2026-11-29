use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CommandStatus {
    Draft,
    Pending,
    Processing,
    PendingImage,
    GeneratingImage,
    AwaitingReview,
    PendingVideo,
    GeneratingVideo,
    Done,
    Failed,
}

impl CommandStatus {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Draft => "draft",
            Self::Pending => "pending",
            Self::Processing => "processing",
            Self::PendingImage => "pending_image",
            Self::GeneratingImage => "generating_image",
            Self::AwaitingReview => "awaiting_review",
            Self::PendingVideo => "pending_video",
            Self::GeneratingVideo => "generating_video",
            Self::Done => "done",
            Self::Failed => "failed",
        }
    }

    pub fn from_str(s: &str) -> Option<Self> {
        match s {
            "draft" => Some(Self::Draft),
            "pending" => Some(Self::Pending),
            "processing" => Some(Self::Processing),
            "pending_image" => Some(Self::PendingImage),
            "generating_image" => Some(Self::GeneratingImage),
            "awaiting_review" => Some(Self::AwaitingReview),
            "pending_video" => Some(Self::PendingVideo),
            "generating_video" => Some(Self::GeneratingVideo),
            "done" => Some(Self::Done),
            "failed" => Some(Self::Failed),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum ExecutionMode {
    #[default]
    #[serde(rename = "muse2api", alias = "muse2_api")]
    Muse2Api,
    AgentPoll,
}

impl ExecutionMode {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Muse2Api => "muse2api",
            Self::AgentPoll => "agent_poll",
        }
    }

    pub fn from_str(s: &str) -> Option<Self> {
        match s.trim().to_lowercase().as_str() {
            "muse2api" => Some(Self::Muse2Api),
            "agent_poll" => Some(Self::AgentPoll),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum MediaProvider {
    #[default]
    Muse,
    Flow,
}

impl MediaProvider {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Muse => "muse",
            Self::Flow => "flow",
        }
    }

    pub fn from_str(s: &str) -> Option<Self> {
        match s.trim().to_lowercase().as_str() {
            "muse" | "muse2api" => Some(Self::Muse),
            "flow" | "flow2api" => Some(Self::Flow),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum TaskKind {
    #[default]
    ImageToVideo,
    ImageOnly,
    VideoOnly,
    LegacyPoll,
}

impl TaskKind {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::ImageToVideo => "image_to_video",
            Self::ImageOnly => "image_only",
            Self::VideoOnly => "video_only",
            Self::LegacyPoll => "legacy_poll",
        }
    }

    pub fn from_str(s: &str) -> Option<Self> {
        match s.trim().to_lowercase().as_str() {
            "image_to_video" => Some(Self::ImageToVideo),
            "image_only" => Some(Self::ImageOnly),
            "video_only" => Some(Self::VideoOnly),
            "legacy_poll" => Some(Self::LegacyPoll),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum FileDirection {
    Input,
    Output,
}

impl FileDirection {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Input => "input",
            Self::Output => "output",
        }
    }

    pub fn from_str(s: &str) -> Option<Self> {
        match s {
            "input" => Some(Self::Input),
            "output" => Some(Self::Output),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum FileStage {
    #[default]
    Input,
    #[serde(rename = "stage1_image")]
    Stage1Image,
    OutputVideo,
    Output,
}

impl FileStage {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Input => "input",
            Self::Stage1Image => "stage1_image",
            Self::OutputVideo => "output_video",
            Self::Output => "output",
        }
    }

    pub fn from_str(s: &str) -> Option<Self> {
        match s {
            "input" => Some(Self::Input),
            "stage1_image" => Some(Self::Stage1Image),
            "output_video" => Some(Self::OutputVideo),
            "output" => Some(Self::Output),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CommandFile {
    pub file_id: String,
    pub filename: String,
    pub size: u64,
    pub content_type: String,
    pub direction: FileDirection,
    #[serde(default)]
    pub stage: FileStage,
    #[serde(default)]
    pub round: u32,
    pub key: String,
    pub download_url: String,
}

fn default_one() -> u32 {
    1
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CommandRecord {
    pub id: String,
    pub text: String,
    pub source: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub batch_id: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub allowed_accounts: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub claimed_by: Option<String>,
    pub status: CommandStatus,
    pub result: Option<String>,
    pub files: Vec<CommandFile>,
    pub created_at: String,
    pub updated_at: String,
    pub claimed_at: Option<String>,
    #[serde(default)]
    pub execution_mode: ExecutionMode,
    #[serde(default)]
    pub task_kind: TaskKind,
    #[serde(default)]
    pub image_provider: MediaProvider,
    #[serde(default)]
    pub video_provider: MediaProvider,
    #[serde(default)]
    pub raw_prompt: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub image_prompt: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub video_prompt: Option<String>,
    #[serde(default = "default_one")]
    pub image_count: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub aspect_ratio: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub video_duration: Option<u32>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub selected_video_refs: Vec<String>,
    #[serde(default)]
    pub progress: u32,
    #[serde(default)]
    pub image_round: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub queue_ms: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub gen_ms: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error_detail: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub failed_stage: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CreateCommandRequest {
    pub text: String,
    #[serde(default)]
    pub source: Option<String>,
    #[serde(default)]
    pub batch_id: Option<String>,
    #[serde(default)]
    pub allowed_accounts: Vec<String>,
    #[serde(default)]
    pub execution_mode: Option<ExecutionMode>,
    #[serde(default)]
    pub task_kind: Option<TaskKind>,
    #[serde(default)]
    pub image_provider: Option<MediaProvider>,
    #[serde(default)]
    pub video_provider: Option<MediaProvider>,
    #[serde(default)]
    pub raw_prompt: bool,
    #[serde(default)]
    pub image_prompt: Option<String>,
    #[serde(default)]
    pub video_prompt: Option<String>,
    #[serde(default)]
    pub image_count: Option<u32>,
    #[serde(default)]
    pub aspect_ratio: Option<String>,
    #[serde(default)]
    pub video_duration: Option<u32>,
    #[serde(default)]
    pub defer_start: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RegenerateImagesRequest {
    #[serde(default)]
    pub image_prompt: Option<String>,
    #[serde(default)]
    pub image_count: Option<u32>,
    #[serde(default)]
    pub aspect_ratio: Option<String>,
    #[serde(default)]
    pub image_provider: Option<MediaProvider>,
    #[serde(default)]
    pub raw_prompt: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ApproveVideoRequest {
    pub selected_file_ids: Vec<String>,
    #[serde(default)]
    pub video_prompt: Option<String>,
    #[serde(default)]
    pub video_duration: Option<u32>,
    #[serde(default)]
    pub aspect_ratio: Option<String>,
    #[serde(default)]
    pub video_provider: Option<MediaProvider>,
    #[serde(default)]
    pub raw_prompt: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BatchApproveVideoItem {
    pub command_id: String,
    pub selected_file_ids: Vec<String>,
    #[serde(default)]
    pub video_prompt: Option<String>,
    #[serde(default)]
    pub video_duration: Option<u32>,
    #[serde(default)]
    pub aspect_ratio: Option<String>,
    #[serde(default)]
    pub video_provider: Option<MediaProvider>,
    #[serde(default)]
    pub raw_prompt: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BatchApproveVideoRequest {
    pub items: Vec<BatchApproveVideoItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ClearHistoryRequest {
    #[serde(default)]
    pub statuses: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RuntimeBridgeSettings {
    pub execution_mode: ExecutionMode,
    pub muse2api_url: String,
    pub muse2api_key_set: bool,
    pub worker_concurrency: u32,
    #[serde(default)]
    pub flow2api_url: String,
    #[serde(default)]
    pub flow2api_key_set: bool,
    #[serde(default)]
    pub flow2api_admin_user: String,
    #[serde(default)]
    pub flow2api_admin_pass_set: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UpdateRuntimeBridgeSettings {
    #[serde(default)]
    pub execution_mode: Option<ExecutionMode>,
    #[serde(default)]
    pub muse2api_url: Option<String>,
    #[serde(default)]
    pub muse2api_key: Option<String>,
    #[serde(default)]
    pub worker_concurrency: Option<u32>,
    #[serde(default)]
    pub flow2api_url: Option<String>,
    #[serde(default)]
    pub flow2api_key: Option<String>,
    #[serde(default)]
    pub flow2api_admin_user: Option<String>,
    #[serde(default)]
    pub flow2api_admin_pass: Option<String>,
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CommandsListResponse {
    pub commands: Vec<CommandRecord>,
    #[serde(default = "default_true")]
    pub bridge_active: bool,
    #[serde(default)]
    pub stop_poll: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BridgeControlState {
    pub active: bool,
    pub stop_poll: bool,
    pub last_heartbeat_at: Option<String>,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UploadUrlRequest {
    pub filename: String,
    pub content_type: String,
    pub size: u64,
    pub direction: FileDirection,
    #[serde(default)]
    pub stage: Option<FileStage>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UploadUrlResponse {
    pub file_id: String,
    pub key: String,
    pub filename: String,
    pub size: u64,
    pub content_type: String,
    pub direction: FileDirection,
    pub upload_url: String,
    pub upload_expires_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SubmitResultRequest {
    pub status: CommandStatus,
    pub result: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HealthResponse {
    pub ok: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ErrorResponse {
    pub error: String,
}
