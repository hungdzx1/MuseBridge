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
} from 'lucide-react';

export const DEFAULT_PROCESSING_CONFIG = {
  appendToPrompt: true,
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

export default function ProcessingConfigPanel({ config, onChange, bridgeStopped = false }) {
  const [advancedOpen, setAdvancedOpen] = useState(true);

  const patch = (partial) => onChange({ ...config, ...partial });

  return (
    <aside className="w-76 shrink-0 bg-[#FAFAFA] border border-zinc-200 rounded-2xl p-4 flex flex-col gap-4 overflow-y-auto">
      {/* Header */}
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-bold text-zinc-950 flex items-center gap-2">
          <SlidersHorizontal className="w-4 h-4 text-zinc-700" />
          Cấu hình xử lý
        </h2>
        <label
          className="inline-flex items-center gap-1.5 text-[11px] text-zinc-500 cursor-pointer select-none"
          title="Tự động ghép cấu hình này vào cuối Prompt gửi cho Muse"
        >
          <input
            type="checkbox"
            checked={config.appendToPrompt}
            onChange={(e) => patch({ appendToPrompt: e.target.checked })}
            className="accent-zinc-900"
          />
          Ghép Prompt
        </label>
      </div>

      {/* Mode Radio Cards */}
      <div className="flex flex-col gap-2">
        <div className="text-xs font-semibold text-zinc-700">Chế độ xử lý</div>
        <div className="flex flex-col gap-2">
          {MODES.map((m) => {
            const active = config.mode === m.id;
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => patch({ mode: m.id })}
                className={`w-full text-left p-3 rounded-xl border transition cursor-pointer flex items-start gap-2.5 ${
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
                    {m.title}
                    {m.pro && <Crown className="w-3.5 h-3.5 text-zinc-900" />}
                  </div>
                  <div className="text-[11px] text-zinc-500 mt-0.5 leading-snug">{m.desc}</div>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* TTS Voice */}
      <div className="flex flex-col gap-1.5">
        <label className="text-xs font-semibold text-zinc-700">Giọng đọc (TTS)</label>
        <div className="relative flex items-center">
          <AudioLines className="w-3.5 h-3.5 text-zinc-500 absolute left-3 pointer-events-none" />
          <select
            value={config.ttsVoice}
            onChange={(e) => patch({ ttsVoice: e.target.value })}
            className="w-full bg-white border border-zinc-200 hover:border-zinc-400 focus:border-zinc-900 rounded-xl pl-8 pr-3 py-2 text-xs font-medium text-zinc-900 outline-none cursor-pointer"
          >
            {TTS_OPTIONS.map((v) => (
              <option key={v.id} value={v.id}>
                {v.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Output Settings */}
      <div className="flex flex-col gap-2.5">
        <div className="text-xs font-semibold text-zinc-700">Đầu ra</div>

        <div className="grid grid-cols-12 items-center gap-2">
          <span className="col-span-5 text-xs text-zinc-500">Định dạng</span>
          <div className="col-span-7 relative flex items-center">
            <Film className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 pointer-events-none" />
            <select
              value={config.format}
              onChange={(e) => patch({ format: e.target.value })}
              className="w-full bg-white border border-zinc-200 focus:border-zinc-900 rounded-lg pl-7 pr-2 py-1.5 text-xs font-medium text-zinc-900 outline-none cursor-pointer"
            >
              <option value="mp4">MP4 (khuyến nghị)</option>
              <option value="mov">MOV</option>
              <option value="png">Ảnh PNG / JPG</option>
            </select>
          </div>
        </div>

        <div className="grid grid-cols-12 items-center gap-2">
          <span className="col-span-5 text-xs text-zinc-500">Độ phân giải</span>
          <select
            value={config.resolution}
            onChange={(e) => patch({ resolution: e.target.value })}
            className="col-span-7 bg-white border border-zinc-200 focus:border-zinc-900 rounded-lg px-2.5 py-1.5 text-xs font-medium text-zinc-900 outline-none cursor-pointer"
          >
            <option value="1080p">1080p (FHD)</option>
            <option value="720p">720p (HD)</option>
            <option value="4k">4K (UHD)</option>
          </select>
        </div>

        <div className="grid grid-cols-12 items-center gap-2">
          <span className="col-span-5 text-xs text-zinc-500">FPS / Tỉ lệ</span>
          <div className="col-span-7 grid grid-cols-2 gap-1.5">
            <select
              value={config.fps}
              onChange={(e) => patch({ fps: e.target.value })}
              className="bg-white border border-zinc-200 focus:border-zinc-900 rounded-lg px-2 py-1.5 text-xs font-medium text-zinc-900 outline-none cursor-pointer"
            >
              <option value="30">30 FPS</option>
              <option value="60">60 FPS</option>
              <option value="24">24 FPS</option>
            </select>
            <select
              value={config.aspectRatio}
              onChange={(e) => patch({ aspectRatio: e.target.value })}
              className="bg-white border border-zinc-200 focus:border-zinc-900 rounded-lg px-2 py-1.5 text-xs font-medium text-zinc-900 outline-none cursor-pointer"
            >
              <option value="9:16">9:16</option>
              <option value="16:9">16:9</option>
              <option value="1:1">1:1</option>
            </select>
          </div>
        </div>
      </div>

      {/* Advanced Toggles */}
      <div className="border-t border-zinc-200 pt-3 flex flex-col gap-1.5">
        <button
          type="button"
          onClick={() => setAdvancedOpen((v) => !v)}
          className="flex items-center justify-between text-xs font-semibold text-zinc-800 cursor-pointer mb-1"
        >
          <span>Tùy chọn nâng cao</span>
          {advancedOpen ? (
            <ChevronUp className="w-3.5 h-3.5 text-zinc-500" />
          ) : (
            <ChevronDown className="w-3.5 h-3.5 text-zinc-500" />
          )}
        </button>

        {advancedOpen && (
          <div className="flex flex-col gap-1">
            <ToggleRow
              icon={Scissors}
              label="Tự động chia cảnh"
              checked={config.autoSplitScenes}
              onChange={(v) => patch({ autoSplitScenes: v })}
            />
            <ToggleRow
              icon={Ratio}
              label={`Chuẩn hóa tỉ lệ (${config.aspectRatio})`}
              checked={config.normalizeAspectRatio}
              onChange={(v) => patch({ normalizeAspectRatio: v })}
            />
            <ToggleRow
              icon={Sparkles}
              label="Tăng chất lượng (Upscale)"
              checked={config.upscale}
              onChange={(v) => patch({ upscale: v })}
            />
            <ToggleRow
              icon={Zap}
              label="Bật lại Poll ngầm khi gửi"
              checked={config.autoWakePoll || bridgeStopped}
              onChange={(v) => patch({ autoWakePoll: v })}
            />
          </div>
        )}
      </div>
    </aside>
  );
}
