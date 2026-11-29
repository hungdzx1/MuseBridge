import React, { useState } from 'react';
import {
  SlidersHorizontal,
  Crown,
  AudioLines,
  Film,
  Scissors,
  Ratio,
  Sparkles,
  ChevronUp,
  ChevronDown,
  Zap,
  Image as ImageIcon,
  Clock,
  Layers,
} from 'lucide-react';

export const DEFAULT_PROCESSING_CONFIG = {
  taskKind: 'image_only', // 'image_only' | 'video_only'
  imageProvider: 'muse', // 'muse' | 'flow'
  videoProvider: 'muse', // 'muse' | 'flow'
  rawPrompt: false, // true = send exact user prompt without muse2api auto Chinese wrapper
  imageCount: 2, // 1..4 images per task in Stage 1
  videoDuration: 5, // 5 | 6 | 8 | 10
  appendToPrompt: false,
  mode: 'auto', // 'auto' | 'remake' | 'remake_pro'
  ttsVoice: 'keep_original',
  format: 'mp4',
  resolution: '1080p',
  fps: '30',
  autoSplitScenes: false,
  normalizeAspectRatio: true,
  aspectRatio: '9:16',
  upscale: false,
  autoWakePoll: false,
};

const TASK_KINDS = [
  {
    id: 'image_only',
    title: 'Chỉ tạo Ảnh (Full-Res)',
    desc: 'Tạo ảnh gốc độ phân giải cao từ prompt & file tham chiếu',
  },
  {
    id: 'video_only',
    title: 'Tạo Video trực tiếp',
    desc: 'Đi thẳng từ ảnh/video/audio tham chiếu sang video MP4',
  },
];

const MODES = [
  {
    id: 'auto',
    title: 'Tự động (khuyến nghị)',
    desc: 'Tối ưu theo nội dung và tài nguyên',
  },
  {
    id: 'remake',
    title: 'Remake video',
    desc: 'Tái tạo video từ video gốc',
  },
  {
    id: 'remake_pro',
    title: 'Remake Pro',
    desc: 'Chất lượng cao, giữ chi tiết tốt hơn',
    pro: true,
  },
];

const TTS_OPTIONS = [
  { id: 'keep_original', label: 'Giữ âm thanh gốc' },
  { id: 'aria_vi', label: 'Aria (Nữ - Tự nhiên)' },
  { id: 'male_review', label: 'Nam trầm (Review chuyên nghiệp)' },
  { id: 'no_voice', label: 'Không lời thoại (chỉ nhạc nền)' },
];

export function compileConfigPromptSuffix(cfg) {
  if (!cfg?.appendToPrompt) return '';
  const lines = [];
  const modeLabel =
    cfg.mode === 'remake_pro'
      ? 'Remake Pro (chất lượng cao, giữ chi tiết tối đa)'
      : cfg.mode === 'remake'
        ? 'Remake video từ video gốc'
        : 'Tự động tối ưu theo nội dung';
  lines.push(`- Chế độ: ${modeLabel}`);

  const voiceObj = TTS_OPTIONS.find((v) => v.id === cfg.ttsVoice);
  if (voiceObj && cfg.ttsVoice !== 'keep_original') {
    lines.push(`- Giọng đọc: ${voiceObj.label}`);
  }

  lines.push(
    `- Đầu ra: ${String(cfg.format || 'mp4').toUpperCase()}, ${cfg.resolution || '1080p'}, ${cfg.fps || '30'} FPS`
  );

  if (cfg.autoSplitScenes) lines.push('- Tự động chia cảnh mượt mà');
  if (cfg.normalizeAspectRatio) {
    lines.push(`- Chuẩn hóa tỉ lệ khung hình ${cfg.aspectRatio || '9:16'}`);
  }
  if (cfg.upscale) lines.push('- Tăng chất lượng hình ảnh (Upscale sắc nét)');

  return `\n\n[Cấu hình xử lý]\n${lines.join('\n')}`;
}

function ToggleRow({ icon: Icon, label, checked, onChange }) {
  return (
    <button
      type="button"
      onClick={() => onChange(!checked)}
      className="w-full flex items-center justify-between gap-2 py-1.5 text-left cursor-pointer group"
    >
      <span className="flex items-center gap-2 text-xs text-zinc-700 group-hover:text-zinc-950 font-medium">
        <Icon className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
        <span>{label}</span>
      </span>
      <span
        className={`w-9 h-5 rounded-full p-0.5 transition-colors shrink-0 flex items-center ${
          checked ? 'bg-zinc-950 justify-end' : 'bg-zinc-200 justify-start'
        }`}
      >
        <span className="w-4 h-4 rounded-full bg-white shadow-xs block" />
      </span>
    </button>
  );
}

export default function ProcessingConfigPanel({
  config,
  onChange,
  bridgeStopped = false,
  executionMode = 'muse2api',
}) {
  const [advancedOpen, setAdvancedOpen] = useState(false);

  const patch = (partial) => onChange({ ...config, ...partial });
  const isMuse2Api = executionMode !== 'agent_poll';

  return (
    <aside className="w-76 shrink-0 bg-[#FAFAFA] border border-zinc-200 rounded-2xl p-4 flex flex-col gap-4 overflow-y-auto">
      {/* Header */}
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-bold text-zinc-950 flex items-center gap-2">
          <SlidersHorizontal className="w-4 h-4 text-zinc-700" />
          Cấu hình xử lý
        </h2>
        <span
          className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
            isMuse2Api
              ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
              : 'bg-amber-50 text-amber-800 border border-amber-200'
          }`}
        >
          {isMuse2Api ? 'muse2api' : 'Agent Poll'}
        </span>
      </div>

      {/* 2-Stage Pipeline Selector (muse2api mode) */}
      {isMuse2Api && (
        <div className="flex flex-col gap-2">
          <div className="text-xs font-semibold text-zinc-700 flex items-center gap-1.5">
            <Layers className="w-3.5 h-3.5 text-zinc-500" /> Luồng tạo (Task Pipeline)
          </div>
          <div className="flex flex-col gap-1.5">
            {TASK_KINDS.map((tk) => {
              const active = (config.taskKind || 'image_to_video') === tk.id;
              return (
                <button
                  key={tk.id}
                  type="button"
                  onClick={() => patch({ taskKind: tk.id })}
                  className={`w-full text-left p-2.5 rounded-xl border transition cursor-pointer flex items-start gap-2.5 ${
                    active
                      ? 'bg-white border-zinc-900 shadow-2xs'
                      : 'bg-white/70 border-zinc-200 hover:border-zinc-400'
                  }`}
                >
                  <span
                    className={`mt-0.5 w-4 h-4 rounded-full border flex items-center justify-center shrink-0 ${
                      active ? 'border-zinc-950' : 'border-zinc-300'
                    }`}
                  >
                    {active && <span className="w-2 h-2 rounded-full bg-zinc-950" />}
                  </span>
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-zinc-950 flex items-center gap-1.5">
                      <span>{tk.title}</span>
                    </div>
                    <div className="text-[11px] text-zinc-500 mt-0.5 leading-snug">{tk.desc}</div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Stage 1 Image Count + Provider + Aspect Ratio + Video Duration */}
      <div className="flex flex-col gap-2.5 border-t border-zinc-200 pt-3">
        <div className="text-xs font-semibold text-zinc-700">Model & Thông số ảnh / video</div>

        {isMuse2Api && config.taskKind !== 'video_only' && (
          <div className="grid grid-cols-12 items-center gap-2">
            <span className="col-span-5 text-xs text-zinc-500 flex items-center gap-1">
              <ImageIcon className="w-3.5 h-3.5" /> Model Ảnh
            </span>
            <div className="col-span-7 grid grid-cols-2 gap-1">
              {[
                { id: 'muse', label: 'Muse' },
                { id: 'flow', label: 'Flow' },
              ].map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => patch({ imageProvider: opt.id })}
                  className={`py-1.5 rounded-lg text-xs font-bold border cursor-pointer transition ${
                    (config.imageProvider || 'muse') === opt.id
                      ? 'bg-zinc-950 text-white border-zinc-950'
                      : 'bg-white text-zinc-700 border-zinc-200 hover:border-zinc-400'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        )}

        {isMuse2Api && config.taskKind !== 'image_only' && (
          <div className="grid grid-cols-12 items-center gap-2">
            <span className="col-span-5 text-xs text-zinc-500 flex items-center gap-1">
              <Film className="w-3.5 h-3.5" /> Model Video
            </span>
            <div className="col-span-7 grid grid-cols-2 gap-1">
              {[
                { id: 'muse', label: 'Muse' },
                { id: 'flow', label: 'Flow' },
              ].map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => patch({ videoProvider: opt.id })}
                  className={`py-1.5 rounded-lg text-xs font-bold border cursor-pointer transition ${
                    (config.videoProvider || 'muse') === opt.id
                      ? 'bg-zinc-950 text-white border-zinc-950'
                      : 'bg-white text-zinc-700 border-zinc-200 hover:border-zinc-400'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        )}

        {isMuse2Api && config.taskKind !== 'video_only' && (
          <div className="grid grid-cols-12 items-center gap-2">
            <span className="col-span-6 text-xs text-zinc-500 flex items-center gap-1">
              <ImageIcon className="w-3.5 h-3.5" /> Ảnh bước 1 / Task
            </span>
            <div className="col-span-6 grid grid-cols-4 gap-1">
              {[1, 2, 3, 4].map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => patch({ imageCount: n })}
                  className={`py-1 rounded-lg text-xs font-bold border cursor-pointer transition ${
                    (config.imageCount || 2) === n
                      ? 'bg-zinc-950 text-white border-zinc-950'
                      : 'bg-white text-zinc-700 border-zinc-200 hover:border-zinc-400'
                  }`}
                >
                  {n}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="grid grid-cols-12 items-center gap-2">
          <span className="col-span-5 text-xs text-zinc-500 flex items-center gap-1">
            <Ratio className="w-3.5 h-3.5" /> Tỉ lệ khung
          </span>
          <select
            value={config.aspectRatio || '9:16'}
            onChange={(e) => patch({ aspectRatio: e.target.value })}
            className="col-span-7 bg-white border border-zinc-200 focus:border-zinc-900 rounded-lg px-2.5 py-1.5 text-xs font-medium text-zinc-900 outline-none cursor-pointer"
          >
            <option value="9:16">9:16 (Dọc / TikTok, Reels)</option>
            <option value="16:9">16:9 (Ngang / YouTube)</option>
            <option value="1:1">1:1 (Vuông)</option>
            <option value="4:3">4:3 (Ngang cổ điển)</option>
            <option value="3:4">3:4 (Dọc chân dung)</option>
          </select>
        </div>

        {(!isMuse2Api || config.taskKind !== 'image_only') && (
          <div className="grid grid-cols-12 items-center gap-2">
            <span className="col-span-5 text-xs text-zinc-500 flex items-center gap-1">
              <Clock className="w-3.5 h-3.5" /> Thời lượng
            </span>
            <select
              value={config.videoDuration || 5}
              onChange={(e) => patch({ videoDuration: Number(e.target.value) })}
              className="col-span-7 bg-white border border-zinc-200 focus:border-zinc-900 rounded-lg px-2.5 py-1.5 text-xs font-medium text-zinc-900 outline-none cursor-pointer"
            >
              <option value={5}>5 giây</option>
              <option value={6}>6 giây</option>
              <option value={8}>8 giây</option>
              <option value={10}>10 giây</option>
            </select>
          </div>
        )}

        {isMuse2Api && (
          <div className="pt-1">
            <ToggleRow
              icon={Sparkles}
              label="Gửi prompt gốc (tắt câu lệnh tự chèn)"
              checked={Boolean(config.rawPrompt)}
              onChange={(v) => patch({ rawPrompt: v })}
            />
            {config.rawPrompt && (
              <div className="text-[11px] text-zinc-500 leading-snug pl-5">
                Muse sẽ nhận đúng nguyên văn prompt bạn nhập, không tự chèn thêm câu lệnh 9:16 hay thời lượng.
              </div>
            )}
          </div>
        )}
      </div>

      {/* Advanced / Legacy Prompt Suffix Options */}
      <div className="border-t border-zinc-200 pt-3 flex flex-col gap-2">
        <button
          type="button"
          onClick={() => setAdvancedOpen((v) => !v)}
          className="flex items-center justify-between text-xs font-semibold text-zinc-800 cursor-pointer"
        >
          <span>Tùy chọn Prompt nâng cao</span>
          {advancedOpen ? (
            <ChevronUp className="w-3.5 h-3.5 text-zinc-500" />
          ) : (
            <ChevronDown className="w-3.5 h-3.5 text-zinc-500" />
          )}
        </button>

        {advancedOpen && (
          <div className="flex flex-col gap-2.5 pt-1">
            <label className="inline-flex items-center gap-2 text-xs text-zinc-700 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={config.appendToPrompt}
                onChange={(e) => patch({ appendToPrompt: e.target.checked })}
                className="accent-zinc-900"
              />
              Tự động ghép cấu hình vào cuối Prompt
            </label>

            <div className="flex flex-col gap-1.5">
              {MODES.map((m) => {
                const active = config.mode === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => patch({ mode: m.id })}
                    className={`w-full text-left px-2.5 py-2 rounded-xl border transition cursor-pointer flex items-center justify-between ${
                      active
                        ? 'bg-white border-zinc-900'
                        : 'bg-white/70 border-zinc-200 hover:border-zinc-400'
                    }`}
                  >
                    <span className="text-xs font-bold text-zinc-900 flex items-center gap-1">
                      {m.title}
                      {m.pro && <Crown className="w-3 h-3 text-zinc-900" />}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="relative flex items-center">
              <AudioLines className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 pointer-events-none" />
              <select
                value={config.ttsVoice}
                onChange={(e) => patch({ ttsVoice: e.target.value })}
                className="w-full bg-white border border-zinc-200 rounded-lg pl-8 pr-2 py-1.5 text-xs text-zinc-900 outline-none cursor-pointer"
              >
                {TTS_OPTIONS.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-1.5">
              <select
                value={config.format}
                onChange={(e) => patch({ format: e.target.value })}
                className="bg-white border border-zinc-200 rounded-lg px-2 py-1.5 text-xs text-zinc-900 outline-none cursor-pointer"
              >
                <option value="mp4">MP4</option>
                <option value="mov">MOV</option>
                <option value="png">PNG/JPG</option>
              </select>
              <select
                value={config.resolution}
                onChange={(e) => patch({ resolution: e.target.value })}
                className="bg-white border border-zinc-200 rounded-lg px-2 py-1.5 text-xs text-zinc-900 outline-none cursor-pointer"
              >
                <option value="1080p">1080p</option>
                <option value="720p">720p</option>
                <option value="4k">4K</option>
              </select>
            </div>

            <ToggleRow
              icon={Scissors}
              label="Tự động chia cảnh"
              checked={config.autoSplitScenes}
              onChange={(v) => patch({ autoSplitScenes: v })}
            />
            <ToggleRow
              icon={Sparkles}
              label="Tăng chất lượng (Upscale)"
              checked={config.upscale}
              onChange={(v) => patch({ upscale: v })}
            />
            {!isMuse2Api && (
              <ToggleRow
                icon={Zap}
                label="Bật lại Poll ngầm khi gửi"
                checked={config.autoWakePoll || bridgeStopped}
                onChange={(v) => patch({ autoWakePoll: v })}
              />
            )}
          </div>
        )}
      </div>
    </aside>
  );
}
