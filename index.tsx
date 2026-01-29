import React, { useState, useEffect, useRef } from 'react';
import { createRoot } from 'react-dom/client';

// --- Types & Interfaces ---

interface AudioState {
  audioContext: AudioContext | null;
  sourceNode: AudioBufferSourceNode | null;
  buffer: AudioBuffer | null;
  
  // Graph Nodes
  inputGainNode: GainNode | null;
  lowCutNode: BiquadFilterNode | null;
  highCutNode: BiquadFilterNode | null;
  compressorNode: DynamicsCompressorNode | null;
  dryGainNode: GainNode | null;
  wetGainNode: GainNode | null;
  analyserNode: AnalyserNode | null;
  
  isPlaying: boolean;
  currentTime: number;
  duration: number;
}

interface FileInfo {
  name: string;
  size: number; // bytes
  originalSampleRate: number;
}

interface MasteringSettings {
  targetLUFS: number; 
  ceilingTP: number;
  lowCut: number;
  highCut: number;
  inputGain: number;
  enableFilters: boolean;
}

interface Preset {
  name: string;
  settings: MasteringSettings;
}

const DEFAULT_PRESETS: Preset[] = [
  {
    name: "SoundCloud Default",
    settings: { targetLUFS: -14.0, ceilingTP: -1.0, lowCut: 30, highCut: 18000, inputGain: 0.0, enableFilters: true }
  },
  {
    name: "Hard Techno",
    settings: { targetLUFS: -12.0, ceilingTP: -1.0, lowCut: 28, highCut: 16500, inputGain: 2.0, enableFilters: true }
  },
  {
    name: "Acid Techno",
    settings: { targetLUFS: -13.0, ceilingTP: -1.0, lowCut: 35, highCut: 19000, inputGain: 1.0, enableFilters: true }
  }
];

// --- Helper Functions ---

const formatTime = (seconds: number) => {
  if (isNaN(seconds)) return "0:00";
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
};

const formatBytes = (bytes: number) => {
    if (bytes === 0) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
};

// WAV Encoder
const audioBufferToWav = (buffer: AudioBuffer, opt?: any) => {
    const numChannels = buffer.numberOfChannels;
    const sampleRate = buffer.sampleRate;
    const format = opt && opt.float32 ? 3 : 1;
    const bitDepth = format === 3 ? 32 : 16;
  
    let result;
    if (numChannels === 2) {
      result = interleave(buffer.getChannelData(0), buffer.getChannelData(1));
    } else {
      result = buffer.getChannelData(0);
    }
  
    return encodeWAV(result, numChannels, sampleRate, format, bitDepth);
  }
  
  function interleave(inputL: Float32Array, inputR: Float32Array) {
    const length = inputL.length + inputR.length;
    const result = new Float32Array(length);
    let index = 0;
    let inputIndex = 0;
    while (index < length) {
      result[index++] = inputL[inputIndex];
      result[index++] = inputR[inputIndex];
      inputIndex++;
    }
    return result;
  }
  
  function encodeWAV(samples: Float32Array, numChannels: number, sampleRate: number, format: number, bitDepth: number) {
    const bytesPerSample = bitDepth / 8;
    const blockAlign = numChannels * bytesPerSample;
    const buffer = new ArrayBuffer(44 + samples.length * bytesPerSample);
    const view = new DataView(buffer);
  
    writeString(view, 0, 'RIFF');
    view.setUint32(4, 36 + samples.length * bytesPerSample, true);
    writeString(view, 8, 'WAVE');
    writeString(view, 12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, format, true);
    view.setUint16(22, numChannels, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * blockAlign, true);
    view.setUint16(32, blockAlign, true);
    view.setUint16(34, bitDepth, true);
    writeString(view, 36, 'data');
    view.setUint32(40, samples.length * bytesPerSample, true);
  
    if (format === 1) { // PCM
      floatTo16BitPCM(view, 44, samples);
    } else {
      writeFloat32(view, 44, samples);
    }
  
    return new Blob([view], { type: 'audio/wav' });
  }
  
  function floatTo16BitPCM(output: DataView, offset: number, input: Float32Array) {
    for (let i = 0; i < input.length; i++, offset += 2) {
      const s = Math.max(-1, Math.min(1, input[i]));
      output.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7FFF, true);
    }
  }
  
  function writeFloat32(output: DataView, offset: number, input: Float32Array) {
    for (let i = 0; i < input.length; i++, offset += 4) {
      output.setFloat32(offset, input[i], true);
    }
  }
  
  function writeString(view: DataView, offset: number, string: string) {
    for (let i = 0; i < string.length; i++) {
      view.setUint8(offset + i, string.charCodeAt(i));
    }
  }

// --- Components ---

const Fader = ({ value, min, max, onChange, label, unit, height = "h-40", step = 1, defaultValue }: any) => {
    const trackRef = useRef<HTMLDivElement>(null);
    const [isEditing, setIsEditing] = useState(false);
    const [inputValue, setInputValue] = useState("");

    const updateValue = (clientY: number) => {
        if (!trackRef.current) return;
        const rect = trackRef.current.getBoundingClientRect();
        const percent = Math.max(0, Math.min(1, (rect.bottom - clientY) / rect.height));
        let newValue = min + percent * (max - min);
        if (step) newValue = Math.round(newValue / step) * step;
        onChange(newValue);
    };

    const handleInput = (e: React.MouseEvent | React.TouchEvent) => {
        const clientY = 'touches' in e ? e.touches[0].clientY : e.clientY;
        updateValue(clientY);
        const moveHandler = (ev: MouseEvent | TouchEvent) => {
            const y = 'touches' in ev ? ev.touches[0].clientY : (ev as MouseEvent).clientY;
            updateValue(y);
        };
        const endHandler = () => {
            window.removeEventListener('mousemove', moveHandler);
            window.removeEventListener('mouseup', endHandler);
            window.removeEventListener('touchmove', moveHandler);
            window.removeEventListener('touchend', endHandler);
        };
        if ('touches' in e) {
            window.addEventListener('touchmove', moveHandler);
            window.addEventListener('touchend', endHandler);
        } else {
            window.addEventListener('mousemove', moveHandler);
            window.addEventListener('mouseup', endHandler);
        }
    };

    return (
        <div className="flex flex-col items-center select-none w-16 group relative p-3 bg-[#111] rounded-xl border border-[#333] shadow-lg hover:border-[#444] transition-colors">
            {/* Reset Button */}
            <button 
                onClick={() => onChange(defaultValue)}
                className="mb-2 text-[#555] hover:text-[#ff0033] transition-colors p-1 rounded-full hover:bg-[#222]"
                title="Reset to Default"
            >
                <span className="material-icons text-[14px]">restart_alt</span>
            </button>

            {/* Value Display */}
            <div 
                onClick={() => { setIsEditing(true); setInputValue(value.toString()); }}
                className="mb-2 text-[10px] font-mono font-bold px-1 rounded bg-[#080808] text-[#ff0033] w-full text-center h-5 flex items-center justify-center cursor-text border border-[#222] shadow-inner"
            >
                {isEditing ? (
                    <input 
                        autoFocus className="bg-transparent w-full text-center outline-none text-[#ff0033]" value={inputValue} 
                        onChange={(e) => setInputValue(e.target.value)}
                        onBlur={() => { setIsEditing(false); const n = parseFloat(inputValue); if(!isNaN(n)) onChange(Math.max(min, Math.min(max, n))); }}
                    />
                ) : `${Number(value).toFixed(step < 1 ? 1 : 0)}`}
            </div>

            {/* Fader Track */}
            <div 
                ref={trackRef}
                onMouseDown={handleInput} onTouchStart={handleInput}
                className={`relative w-2.5 ${height} bg-[#050505] rounded-full border border-[#222] shadow-[inset_0_1px_4px_rgba(0,0,0,1)] cursor-ns-resize overflow-visible mb-2`}
            >
                {/* Ticks */}
                <div className="absolute top-0 bottom-0 left-[-8px] flex flex-col justify-between py-1">
                    {[...Array(8)].map((_, i) => <div key={i} className="w-1.5 h-[1px] bg-[#333]"></div>)}
                </div>

                {/* Handle */}
                <div 
                    className="absolute left-1/2 -translate-x-1/2 w-8 h-5 bg-gradient-to-b from-[#333] to-[#111] border border-[#444] shadow-xl flex items-center justify-center z-10 rounded-[2px] group-hover:border-[#666] transition-colors"
                    style={{ bottom: `calc(${((value - min) / (max - min)) * 100}% - 10px)` }}
                >
                    <div className="w-full h-[1px] bg-[#ff0033] shadow-[0_0_4px_#ff0033]"></div>
                </div>
            </div>

            {/* Label */}
            <div className="text-[9px] text-neutral-500 font-bold uppercase tracking-wider text-center flex items-center justify-center leading-tight">
                {label}<br/>
                <span className="text-[7px] opacity-60 ml-0.5">{unit}</span>
            </div>
        </div>
    );
};

const TeacVUMeter = ({ level }: { level: number }) => {
  const db = 20 * Math.log10(Math.max(level, 0.0001));
  const minDb = -20;
  const maxDb = 3;
  const clampedDb = Math.max(minDb, Math.min(maxDb, db));
  
  // Interpolation
  let rotation = -45; 
  if (clampedDb <= 0) {
      const ratio = (clampedDb - (-20)) / 20;
      rotation = -45 + (ratio * 50);
  } else {
      const ratio = clampedDb / 3;
      rotation = 5 + (ratio * 20);
  }

  // Smaller size requested
  return (
    <div className="relative w-[300px] h-[165px] bg-[#0c0c0c] rounded-lg p-1 border border-[#333] shadow-2xl mx-auto flex items-center justify-center select-none transform transition-transform">
        {/* Housing Bezel */}
        <div className="absolute inset-0 bg-gradient-to-b from-[#222] to-[#111] rounded-lg border border-black/50"></div>
        
        {/* The Meter Window - Dark Face */}
        <div className="relative w-[285px] h-[150px] bg-[#111] rounded overflow-hidden shadow-[inset_0_4px_12px_rgba(0,0,0,1)] border border-[#333]">
            
            {/* Background Texture */}
            <div className="absolute inset-0 bg-[url('data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI0IiBoZWlnaHQ9IjQiPgo8cmVjdCB3aWR0aD0iNCIgaGVpZ2h0PSI0IiBmaWxsPSIjMTExIi8+CjxwYXRoIGQ9Ik0wIDBoNHYxSDB6IiBmaWxsPSIjMTYxNjE2IiBmaWxsLW9wYWNpdHk9IjAuMSIvPgo8L3N2Zz4=')] opacity-50"></div>

            {/* Main Scale SVG */}
            <svg viewBox="0 0 300 150" className="absolute inset-0 w-full h-full pointer-events-none">
                {/* Arc Background */}
                <path d="M 60 120 A 130 130 0 0 1 190 55" fill="none" stroke="#333" strokeWidth="6" strokeLinecap="butt" />
                <path d="M 190 55 A 130 130 0 0 1 240 75" fill="none" stroke="#300" strokeWidth="6" strokeLinecap="butt" />

                {/* Active Arc Lines */}
                <path d="M 60 120 A 130 130 0 0 1 190 55" fill="none" stroke="#ddd" strokeWidth="1.5" strokeLinecap="butt" />
                <path d="M 189 55 A 130 130 0 0 1 238 74" fill="none" stroke="#ff0033" strokeWidth="3" strokeLinecap="butt" />

                <g className="font-sans">
                    {/* -20 */}
                    <line x1="60" y1="120" x2="68" y2="113" stroke="#ddd" strokeWidth="1.5" />
                    <text x="55" y="138" fontSize="14" fontWeight="600" fill="#ddd">- 20</text>
                    
                    {/* -10 */}
                    <line x1="102" y1="85" x2="107" y2="92" stroke="#ddd" strokeWidth="1.5" />
                    <text x="96" y="80" fontSize="14" fontWeight="600" fill="#ddd">10</text>

                    {/* -7 */}
                    <line x1="130" y1="70" x2="133" y2="77" stroke="#ddd" strokeWidth="1.5" />
                    <text x="126" y="65" fontSize="14" fontWeight="600" fill="#ddd">7</text>

                    {/* -5 */}
                    <line x1="154" y1="63" x2="155" y2="70" stroke="#ddd" strokeWidth="1.5" />
                    <text x="150" y="56" fontSize="14" fontWeight="600" fill="#ddd">5</text>

                    {/* -3 */}
                    <line x1="174" y1="58" x2="174" y2="65" stroke="#ddd" strokeWidth="1.5" />
                    <text x="170" y="52" fontSize="14" fontWeight="600" fill="#ddd">3</text>

                    {/* 0 */}
                    <line x1="190" y1="56" x2="188" y2="65" stroke="#ddd" strokeWidth="1.5" />
                    <text x="186" y="50" fontSize="16" fill="#ff0033" fontWeight="700">0</text>
                    
                    {/* +3 */}
                    <line x1="236" y1="73" x2="229" y2="78" stroke="#ff0033" strokeWidth="1.5" />
                    <text x="238" y="68" fontSize="14" fill="#ff0033" fontWeight="700">3</text>
                    <text x="249" y="65" fontSize="10" fill="#ff0033" fontWeight="700">+</text>
                </g>

                <text x="150" y="105" textAnchor="middle" fontFamily="sans-serif" fontSize="42" fill="#222" stroke="#333" strokeWidth="1" letterSpacing="-1">VU</text>
                
                <text x="250" y="130" textAnchor="middle" fontFamily="serif" fontSize="14" fontWeight="900" fill="#888" letterSpacing="0.5">TEAC</text>
                
                <text x="255" y="95" textAnchor="middle" fontFamily="sans-serif" fontSize="10" fill="#555" letterSpacing="1">PEAK</text>
            </svg>

            {/* Peak LED */}
            <div className="absolute right-[30px] top-[75px] w-3 h-3 rounded-full bg-[#300] border border-black shadow-inner">
                 <div className={`w-full h-full rounded-full bg-[#ff0033] transition-opacity duration-75 ${db > 0 ? 'opacity-100 shadow-[0_0_10px_#ff0033]' : 'opacity-0'}`}></div>
            </div>

            {/* Needle Pivot */}
            <div className="absolute bottom-[-20px] left-1/2 -translate-x-1/2 w-16 h-12 bg-[#0a0a0a] rounded-t-full flex justify-center pt-2 z-20 border-t border-[#333]">
                <div className="w-2 h-2 bg-[#222] border border-[#444] rounded-full"></div>
            </div>

            {/* Needle */}
            <div 
                className="absolute bottom-[0px] left-1/2 w-[2px] h-[145px] bg-[#ddd] origin-bottom transition-transform duration-[80ms] ease-out z-10 shadow-[0_0_4px_rgba(255,255,255,0.2)]"
                style={{ transform: `translateX(-50%) rotate(${rotation}deg)` }}
            >
                <div className="absolute top-0 w-full h-1/4 bg-[#ff0033]"></div>
            </div>

        </div>
        
        {/* Glass Reflection */}
        <div className="absolute inset-[4px] bg-gradient-to-tr from-transparent via-white/5 to-transparent pointer-events-none rounded z-30"></div>
    </div>
  );
};

const Waveform = ({ buffer, currentTime, duration, onSeek }: { buffer: AudioBuffer | null, currentTime: number, duration: number, onSeek: (time: number) => void }) => {
    const canvasRef = useRef<HTMLCanvasElement>(null);
    
    const handleClick = (e: React.MouseEvent) => {
        if (!buffer || duration === 0) {
            document.getElementById('f')?.click();
            return;
        }
        const rect = e.currentTarget.getBoundingClientRect();
        const x = e.clientX - rect.left;
        const width = rect.width;
        const newTime = (x / width) * duration;
        onSeek(newTime);
    };

    useEffect(() => {
        if (!canvasRef.current) return;
        const ctx = canvasRef.current.getContext('2d')!;
        const w = canvasRef.current.width; 
        const h = canvasRef.current.height;
        
        ctx.fillStyle = '#050505'; 
        ctx.fillRect(0,0,w,h);

        if (!buffer) {
            ctx.fillStyle = '#333';
            ctx.font = 'bold 16px sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText('CLICK TO LOAD SOURCE AUDIO', w/2, h/2);
            return;
        }

        const data = buffer.getChannelData(0); 
        const step = Math.ceil(data.length / w);
        const amp = h / 2;

        for(let i=0; i<w; i++) {
            let min = 1.0; let max = -1.0;
            let sumSq = 0;
            
            for (let j=0; j<step; j++) {
                const idx = (i*step)+j;
                if (idx < data.length) {
                    const datum = data[idx]; 
                    if (datum < min) min = datum;
                    if (datum > max) max = datum;
                    sumSq += datum * datum;
                }
            }
            const rms = Math.sqrt(sumSq / step);

            const hPeak = Math.max(1, (max - min) * amp); 
            const yPeak = (h - hPeak) / 2;
            ctx.fillStyle = '#113366'; 
            ctx.fillRect(i, yPeak, 1, hPeak);

            const hMid = Math.max(1, (rms * 2.5 * amp)); 
            const yMid = (h - hMid) / 2;
            ctx.fillStyle = '#cc6600'; 
            ctx.fillRect(i, yMid, 1, hMid);

            const hHigh = Math.max(1, (rms * 0.8 * amp));
            const yHigh = (h - hHigh) / 2;
            ctx.fillStyle = '#eeeeee';
            ctx.fillRect(i, yHigh, 1, hHigh);
        }
    }, [buffer]);

    return (
        <div 
            onClick={handleClick}
            className="relative h-28 bg-[#050505] rounded border border-[#222] w-full overflow-hidden shadow-inner cursor-pointer group"
        >
            <canvas ref={canvasRef} width={1000} height={112} className="w-full h-full" />
            <div className="absolute top-0 bottom-0 left-0 bg-red-500/80 w-[1px] shadow-[0_0_8px_red] pointer-events-none" style={{ left: `${(currentTime/duration)*100}%` }}></div>
            <div className="absolute inset-0 bg-white/5 opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none"></div>
        </div>
    );
};

const ComparisonTable = ({ buffer, settings, fileInfo, isPlaying, metering }: { buffer: AudioBuffer | null, settings: MasteringSettings, fileInfo: FileInfo, isPlaying: boolean, metering: any }) => {
    
    // Estimate Output Size (WAV 16bit Stereo 44.1kHz)
    const outputSizeBytes = buffer ? (buffer.duration * 44100 * 2 * 2) : 0; 
    
    const Row = ({ label, left, right, highlight = false }: any) => (
        <div className={`grid grid-cols-3 py-1.5 border-b border-[#222] last:border-0 ${highlight ? 'bg-[#ffffff05]' : ''}`}>
            <div className="text-[#666] font-bold uppercase text-[9px] flex items-center">{label}</div>
            <div className="font-mono text-[10px] text-[#999] border-r border-[#222] pr-2">{left}</div>
            <div className={`font-mono text-[10px] pl-2 ${highlight ? 'text-[#ff0033] font-bold' : 'text-white'}`}>{right}</div>
        </div>
    );

    return (
        <div className="w-full bg-[#0a0a0a] border border-[#222] rounded overflow-hidden">
            <div className="grid grid-cols-3 bg-[#111] py-2 border-b border-[#222] text-[9px] font-bold uppercase tracking-widest text-[#555]">
                <div className="pl-3">Metric</div>
                <div>Input Source</div>
                <div className="text-[#ff0033]">Target Output</div>
            </div>
            
            <div className="px-3 py-1">
                 <Row label="Gain Level" left="0.0 dB" right={`${settings.inputGain > 0 ? '+' : ''}${settings.inputGain.toFixed(1)} dB`} />
                 <Row label="Target LUFS" left={isPlaying ? `${metering.lufs.toFixed(1)} (Live)` : "--"} right={`${settings.targetLUFS.toFixed(1)} LUFS`} highlight />
                 <Row label="True Peak" left={isPlaying ? `${metering.peakL.toFixed(1)} (Live)` : "--"} right={`< ${settings.ceilingTP.toFixed(1)} dBTP`} />
                 <Row label="Comp / Limit" left="None" right="Hard Limit (Ratio 20:1)" />
                 <Row label="Low Cut" left="Flat (0 Hz)" right={`${settings.lowCut} Hz (12dB/oct)`} />
                 <Row label="High Cut" left="Flat (20kHz)" right={`${settings.highCut} Hz (12dB/oct)`} />
                 <Row label="Headroom" left="Unknown" right={`${Math.abs(settings.ceilingTP).toFixed(1)} dB`} />
                 <Row label="Sample Rate" left={buffer ? `${fileInfo.originalSampleRate} Hz` : "-"} right="44100 Hz" />
                 <Row label="File Size" left={formatBytes(fileInfo.size)} right={`~${formatBytes(outputSizeBytes)}`} />
                 <Row label="Duration" left={buffer ? formatTime(buffer.duration) : "--:--"} right={buffer ? formatTime(buffer.duration) : "--:--"} />
            </div>
        </div>
    );
};

// --- Main App ---

const App = () => {
  const [audio, setAudio] = useState<AudioState>({
    audioContext: null, sourceNode: null, buffer: null, 
    inputGainNode: null, lowCutNode: null, highCutNode: null, compressorNode: null, analyserNode: null,
    dryGainNode: null, wetGainNode: null,
    isPlaying: false, currentTime: 0, duration: 0,
  });
  const [fileInfo, setFileInfo] = useState<FileInfo>({ name: '', size: 0, originalSampleRate: 0 });
  const [settings, setSettings] = useState<MasteringSettings>(DEFAULT_PRESETS[0].settings);
  const [metering, setMetering] = useState({ rms: 0, peakL: -60, peakR: -60, lufs: -99 });
  const [isProcessing, setIsProcessing] = useState(false);
  const [bypass, setBypass] = useState(false);
  
  const rafRef = useRef<number | null>(null);
  const startTimeRef = useRef(0);
  const offsetRef = useRef(0);

  const initCtx = () => {
      if(audio.audioContext) return audio.audioContext;
      const ctx = new ((window.AudioContext || (window as any).webkitAudioContext) as any)();
      
      const lowCut = ctx.createBiquadFilter(); lowCut.type = 'highpass';
      const highCut = ctx.createBiquadFilter(); highCut.type = 'lowpass';
      const inputGain = ctx.createGain();
      const compressor = ctx.createDynamicsCompressor();
      
      const dryGain = ctx.createGain();
      const wetGain = ctx.createGain();
      
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 2048;

      // Processing Chain
      lowCut.connect(highCut);
      highCut.connect(inputGain);
      inputGain.connect(compressor);
      compressor.connect(wetGain);
      
      // Merge to Analyser (Output)
      wetGain.connect(analyser);
      dryGain.connect(analyser); // Raw signal path
      
      analyser.connect(ctx.destination);

      // Default state: Processed (Wet) active, Dry muted.
      wetGain.gain.value = 1;
      dryGain.gain.value = 0;

      setAudio(prev => ({
          ...prev, 
          audioContext: ctx, 
          lowCutNode: lowCut,
          highCutNode: highCut,
          inputGainNode: inputGain,
          compressorNode: compressor,
          wetGainNode: wetGain,
          dryGainNode: dryGain,
          analyserNode: analyser
      }));
      return ctx;
  };

  const loadFile = async (e: any) => {
      const file = e.target.files[0];
      if(!file) return;
      
      try {
          const ctx = initCtx();
          const arrayBuffer = await file.arrayBuffer();
          // decodeAudioData can fail on invalid/corrupt files
          const buf = await ctx.decodeAudioData(arrayBuffer);
          
          setFileInfo({
              name: file.name,
              size: file.size,
              originalSampleRate: buf.sampleRate
          });
    
          setAudio(prev => ({...prev, buffer: buf, duration: buf.duration, isPlaying: false, currentTime: 0}));
      } catch (err) {
          console.error("Error decoding audio:", err);
          alert("Error: Unable to decode audio file. Please ensure it is a valid format (WAV, MP3, FLAC, etc.) and not corrupted.");
      }
  };

  const playSource = (startOffset: number) => {
      if(!audio.audioContext || !audio.buffer || !audio.lowCutNode || !audio.dryGainNode) return;
      if (audio.sourceNode) { try { audio.sourceNode.stop(); } catch(e) {} }

      const src = audio.audioContext.createBufferSource();
      src.buffer = audio.buffer;
      
      // Connect to Processing Chain
      src.connect(audio.lowCutNode);
      
      // Connect to Dry Path (controlled by dryGainNode)
      src.connect(audio.dryGainNode);
      
      src.start(0, startOffset);
      
      startTimeRef.current = audio.audioContext.currentTime;
      offsetRef.current = startOffset;
      setAudio(prev => ({...prev, isPlaying: true, sourceNode: src}));
  };

  const togglePlay = () => {
      if(audio.isPlaying) {
          audio.sourceNode?.stop();
          setAudio(prev => ({...prev, isPlaying: false}));
          if(audio.audioContext) offsetRef.current += audio.audioContext.currentTime - startTimeRef.current;
      } else {
          playSource(offsetRef.current);
      }
  };

  const seek = (time: number) => {
      if (!audio.buffer) return;
      const newTime = Math.max(0, Math.min(time, audio.duration));
      offsetRef.current = newTime;
      setAudio(prev => ({...prev, currentTime: newTime}));
      if (audio.isPlaying) playSource(newTime);
  };

  // Handle Bypass Logic
  useEffect(() => {
    if(!audio.audioContext || !audio.dryGainNode || !audio.wetGainNode) return;
    const t = audio.audioContext.currentTime;
    
    if(bypass) {
        // Before (Dry) Active
        audio.wetGainNode.gain.setTargetAtTime(0, t, 0.05);
        audio.dryGainNode.gain.setTargetAtTime(1, t, 0.05);
    } else {
        // After (Wet) Active
        audio.wetGainNode.gain.setTargetAtTime(1, t, 0.05);
        audio.dryGainNode.gain.setTargetAtTime(0, t, 0.05);
    }
  }, [bypass, audio.dryGainNode, audio.wetGainNode]);

  useEffect(() => {
      if(!audio.lowCutNode || !audio.highCutNode || !audio.inputGainNode || !audio.compressorNode) return;
      
      audio.lowCutNode.frequency.setTargetAtTime(settings.lowCut, audio.audioContext!.currentTime, 0.1);
      audio.highCutNode.frequency.setTargetAtTime(settings.highCut, audio.audioContext!.currentTime, 0.1);
      audio.inputGainNode.gain.setTargetAtTime(Math.pow(10, settings.inputGain / 20), audio.audioContext!.currentTime, 0.1);
      
      // CRITICAL: Set Compressor Threshold to Ceiling TP to act as a limiter.
      audio.compressorNode.threshold.setTargetAtTime(settings.ceilingTP, audio.audioContext!.currentTime, 0.1);
      audio.compressorNode.knee.value = 0;
      audio.compressorNode.ratio.value = 20; 
      audio.compressorNode.attack.value = 0.003;
      audio.compressorNode.release.value = 0.25;

  }, [settings, audio.lowCutNode]);

  const applyAndSave = async () => {
      if(!audio.buffer) return;
      setIsProcessing(true);
      const offlineCtx = new OfflineAudioContext(audio.buffer.numberOfChannels, audio.buffer.length, 44100);
      const src = offlineCtx.createBufferSource();
      src.buffer = audio.buffer;

      const lowCut = offlineCtx.createBiquadFilter(); 
      lowCut.type = 'highpass'; lowCut.frequency.value = settings.lowCut;
      const highCut = offlineCtx.createBiquadFilter(); 
      highCut.type = 'lowpass'; highCut.frequency.value = settings.highCut;
      const gain = offlineCtx.createGain(); 
      gain.gain.value = Math.pow(10, settings.inputGain / 20);
      const comp = offlineCtx.createDynamicsCompressor();
      
      comp.threshold.value = settings.ceilingTP;
      comp.knee.value = 0;
      comp.ratio.value = 20;
      comp.attack.value = 0.003;
      comp.release.value = 0.25;

      src.connect(lowCut);
      lowCut.connect(highCut);
      highCut.connect(gain);
      gain.connect(comp);
      comp.connect(offlineCtx.destination);
      src.start(0);

      const renderedBuffer = await offlineCtx.startRendering();
      if (audio.sourceNode) audio.sourceNode.stop();
      setAudio(prev => ({...prev, buffer: renderedBuffer, isPlaying: false, currentTime: 0})); 
      offsetRef.current = 0;
      
      const wavBlob = audioBufferToWav(renderedBuffer, { float32: false });
      const url = URL.createObjectURL(wavBlob);
      const a = document.createElement('a');
      a.style.display = 'none';
      a.href = url;
      a.download = `mastered_${Date.now()}.wav`;
      document.body.appendChild(a);
      a.click();
      window.URL.revokeObjectURL(url);
      setIsProcessing(false);
  };

  useEffect(() => {
      if(!audio.analyserNode) return;
      const data = new Float32Array(audio.analyserNode.fftSize);
      const loop = () => {
          audio.analyserNode?.getFloatTimeDomainData(data);
          let sum = 0; let peak = 0;
          for(let i=0; i<data.length; i++) { const v = data[i]; sum += v*v; if(Math.abs(v)>peak) peak=Math.abs(v); }
          const rms = Math.sqrt(sum/data.length);
          const db = 20*Math.log10(rms || 0.0001);
          setMetering({ rms, lufs: db, peakL: 20*Math.log10(peak || 0.0001), peakR: 20*Math.log10(peak || 0.0001) }); 
          
          if(audio.isPlaying && audio.audioContext) {
              const t = audio.audioContext.currentTime - startTimeRef.current + offsetRef.current;
              if (t >= audio.duration) {
                  setAudio(p => ({...p, isPlaying: false, currentTime: 0}));
                  offsetRef.current = 0;
              } else {
                  setAudio(p => ({...p, currentTime: t}));
              }
          }
          rafRef.current = requestAnimationFrame(loop);
      };
      loop();
      return () => cancelAnimationFrame(rafRef.current!);
  }, [audio.isPlaying, audio.analyserNode]);

  return (
    <div className="flex flex-col h-screen bg-[#050505] text-neutral-200 overflow-hidden font-sans select-none">
        
        {/* Header */}
        <header className="shrink-0 h-10 bg-[#0a0a0a] border-b border-[#222] flex items-center justify-between px-4 z-50">
            <div className="flex items-center gap-2">
                <div className="bg-[#ff0033] w-1.5 h-4 rounded-sm shadow-[0_0_8px_#ff0033]"></div>
                <div>
                    <h1 className="text-[10px] font-black uppercase tracking-[0.2em] text-white leading-tight">Tyler Durden</h1>
                    <h2 className="text-[8px] font-bold uppercase tracking-wider text-[#666]">SoundCloud Studio</h2>
                </div>
            </div>
            <div className="flex gap-2">
                <button 
                    onClick={()=>document.getElementById('f')?.click()} 
                    className="px-3 py-1 bg-[#1a1a1a] text-[9px] font-bold uppercase rounded text-white border border-[#333] hover:bg-[#222] transition-colors"
                >
                    Load Audio
                </button>
                <input type="file" id="f" hidden onChange={loadFile} accept="audio/*,.wav,.mp3,.flac,.aiff,.ogg,.m4a" />
                
                <button 
                    onClick={applyAndSave}
                    disabled={!audio.buffer || isProcessing}
                    className={`px-3 py-1 text-[9px] font-bold uppercase rounded text-white transition-all ${isProcessing ? 'bg-gray-700' : 'bg-[#ff0033] hover:bg-[#cc0029] shadow-[0_0_12px_rgba(255,0,51,0.4)]'}`}
                >
                    {isProcessing ? 'Mastering...' : 'Apply Changes & Save'}
                </button>
            </div>
        </header>

        {/* Content */}
        <div className="flex-1 overflow-y-auto no-scrollbar bg-[#080808]">
            <div className="max-w-4xl mx-auto p-4 space-y-6">
                
                {/* Visuals */}
                <section className="flex flex-col items-center gap-4">
                    <TeacVUMeter level={metering.rms} />
                    
                    <div className="w-full bg-[#0a0a0a] p-1 rounded border border-[#222]">
                        <Waveform buffer={audio.buffer} currentTime={audio.currentTime} duration={audio.duration} onSeek={seek} />
                        <div className="flex items-center justify-between mt-1 px-1 bg-[#0a0a0a] py-1">
                             <span className="font-mono text-[9px] text-[#444]">{formatTime(audio.currentTime)}</span>
                             <button onClick={togglePlay} className={`w-8 h-6 rounded flex items-center justify-center transition-all ${audio.isPlaying ? 'text-[#ff0033] bg-[#111]' : 'text-[#666] hover:text-white'}`}>
                                <span className="material-icons text-lg">{audio.isPlaying ? 'pause' : 'play_arrow'}</span>
                             </button>
                             <span className="font-mono text-[9px] text-[#444]">{formatTime(audio.duration)}</span>
                        </div>
                    </div>
                </section>

                {/* Presets & Bypass Control */}
                <section className="bg-[#0c0c0c] rounded border border-[#222] p-2">
                    <div className="flex flex-row gap-4 justify-center items-center overflow-x-auto no-scrollbar">
                        <div className="flex gap-2">
                            {DEFAULT_PRESETS.map(p => {
                                const isActive = JSON.stringify(settings) === JSON.stringify(p.settings);
                                return (
                                    <button key={p.name} onClick={()=>setSettings(p.settings)} 
                                        className={`min-w-[80px] py-1.5 px-3 text-[9px] font-bold uppercase rounded border transition-all whitespace-nowrap ${isActive ? 'border-[#ff0033] bg-[#ff0033] text-white shadow-[0_0_8px_rgba(255,0,51,0.2)]' : 'border-[#333] bg-[#111] text-[#666] hover:bg-[#1a1a1a] hover:text-[#999]'}`}>
                                        {p.name}
                                    </button>
                                );
                            })}
                        </div>
                        
                        <div className="w-[1px] h-6 bg-[#333]"></div>

                        <button 
                            onClick={() => setBypass(!bypass)}
                            className={`min-w-[80px] py-1.5 px-3 text-[9px] font-bold uppercase rounded border transition-all whitespace-nowrap flex items-center gap-1 ${!bypass ? 'border-[#ff0033] bg-[#111] text-[#ff0033] shadow-[inset_0_0_8px_rgba(255,0,51,0.2)]' : 'border-[#555] bg-[#333] text-white'}`}
                        >
                            <span className="material-icons text-[12px]">{bypass ? 'power_off' : 'compare_arrows'}</span>
                            {bypass ? 'BEFORE (DRY)' : 'AFTER (WET)'}
                        </button>
                    </div>
                </section>

                {/* Console */}
                <section className="bg-[#0c0c0c] rounded border border-[#222] p-6 shadow-xl relative">
                     {/* Bypass Overlay for Controls */}
                     {bypass && (
                         <div className="absolute inset-0 bg-black/60 z-20 flex items-center justify-center backdrop-blur-[1px] rounded">
                             <div className="text-[#ff0033] font-black uppercase tracking-widest text-lg border border-[#ff0033] px-4 py-2 rounded bg-black shadow-[0_0_15px_#ff0033]">Bypass Mode Active</div>
                         </div>
                     )}

                     {/* Faders - Even Spacing */}
                     <div className="flex flex-wrap justify-between items-start gap-4 px-8">
                        <Fader label="Low Cut" unit="Hz" min={20} max={60} value={settings.lowCut} defaultValue={30} onChange={(v:any)=>setSettings(s=>({...s, lowCut:v}))} />
                        <Fader label="High Cut" unit="Hz" min={15000} max={20000} value={settings.highCut} defaultValue={18000} onChange={(v:any)=>setSettings(s=>({...s, highCut:v}))} />
                        <Fader label="Tgt LUFS" unit="" min={-18} max={-8} step={0.5} value={settings.targetLUFS} defaultValue={-14} onChange={(v:any)=>setSettings(s=>({...s, targetLUFS:v}))} />
                        <Fader label="Ceil TP" unit="dB" min={-3.0} max={-0.1} step={0.1} value={settings.ceilingTP} defaultValue={-1.0} onChange={(v:any)=>setSettings(s=>({...s, ceilingTP:v}))} />
                        <Fader label="In Gain" unit="dB" min={-12} max={12} step={0.1} value={settings.inputGain} defaultValue={0} onChange={(v:any)=>setSettings(s=>({...s, inputGain:v}))} />
                     </div>

                     {/* Stats Readout */}
                     <div className="flex justify-center gap-12 mt-8">
                        <div className="text-center bg-[#050505] px-6 py-3 rounded border border-[#222] shadow-[inset_0_2px_4px_rgba(0,0,0,1)]">
                            <div className="text-[9px] text-[#555] uppercase font-bold tracking-widest mb-1">LUFS (Live)</div>
                            <div className={`font-mono text-xl font-black ${metering.lufs > settings.targetLUFS ? 'text-[#ffcc00]' : 'text-[#ff0033]'}`}>
                                {metering.lufs > -90 ? metering.lufs.toFixed(1) : '-Inf'}
                            </div>
                        </div>
                        <div className="text-center bg-[#050505] px-6 py-3 rounded border border-[#222] shadow-[inset_0_2px_4px_rgba(0,0,0,1)]">
                             <div className="text-[9px] text-[#555] uppercase font-bold tracking-widest mb-1">True Peak</div>
                             <div className={`font-mono text-xl font-black ${metering.peakL > settings.ceilingTP ? 'text-white' : 'text-[#00ff44]'}`}>
                                {metering.peakL > -90 ? metering.peakL.toFixed(1) : '-Inf'}
                             </div>
                        </div>
                     </div>
                </section>

                {/* Mastering Comparison (Below Console) */}
                <section>
                     <ComparisonTable buffer={audio.buffer} settings={settings} fileInfo={fileInfo} isPlaying={audio.isPlaying} metering={metering} />
                </section>
                
                <div className="h-6"></div>
            </div>
        </div>

        {/* Footer */}
        <footer className="shrink-0 h-6 bg-[#0a0a0a] border-t border-[#222] flex items-center justify-between px-4 text-[9px] font-mono text-[#555] uppercase tracking-wider">
             <div className="flex items-center gap-2"><div className={`w-1.5 h-1.5 rounded-full ${isProcessing ? 'bg-yellow-500 animate-pulse' : 'bg-[#ff0033]'}`}></div> {isProcessing ? 'PROCESSING AUDIO...' : 'SYSTEM READY'}</div>
             <div>SC-MASTERING-ENGINE v1.0</div>
        </footer>
    </div>
  );
};

const root = createRoot(document.getElementById('root')!);
root.render(<App />);