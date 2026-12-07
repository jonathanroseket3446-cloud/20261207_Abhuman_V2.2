import { AntibodyType, TargetPipelineParams, ToolchainSettings } from '../types';

export const DEFAULT_VHH_PARAMS: TargetPipelineParams = {
  s1RunType: 'k_point_explore',
  s1MaxK: 1,
  s1Mode: 'all',
  s1Limit: 500,
  threads: 64,

  // Matches run_ultimate_pipeline_full_VHH.sh line 349
  s2MaxVh: 11,
  s2MaxVl: 1,
  s2MinMuts: 3,
  s2MaxMuts: 11,
  s2MaxClinicalCandidates: 150000,
  s2SweetSpotK: -1,
  s2GaussianSigma: 2,
  s2MinAf3Score: 0.1,
  s2McLimit: 15000000,
  s2DisableGlycoFilter: false,
  s2MaxVhInstability: null,
  s2MaxVlInstability: null,
  s2MinVhPi: null,
  s2MaxVhPi: null,
  s2MinVlPi: null,
  s2MaxVlPi: null,

  // Matches run_ultimate_pipeline_full_VHH.sh line 28 & 413
  s3MsaStrategy: 'fresh',
  s3TopN: 1000,
  s3SweetSpotK: -1,
  s3GaussianSigma: 2,
  s3MinAf3Score: 0.1,

  // Matches 14 & 15 defaults
  s4ProgenModel: '/share/users/zengxin/data/public_db/checkpoints/progen/progen2-medium',
  s4ProgenDevice: 'cuda:0',
  s4AdaWorkers: 15,

  // Matches run_ultimate_pipeline_full_VHH.sh line 524
  s5TopK: 1000,
  s5SweetSpotK: -1,
  s5GaussianSigma: 1.5,

  baselineCpus: 16,
};

export const DEFAULT_VHVL_PARAMS: TargetPipelineParams = {
  ...DEFAULT_VHH_PARAMS,
  // Matches run_ultimate_pipeline_full_VHVL.sh line 349
  s2MaxVh: 7,
  s2MaxVl: 7,
  s2MinMuts: 1,
  s2MaxMuts: 12,
};

export const DEFAULT_TOOLCHAIN_SETTINGS: ToolchainSettings = {
  sshHost: '',
  sshPort: '22',
  sshUser: 'zengxin',
  sshPass: '',
  remoteBasePath: '/share/users/zengxin/workspace/humanization',
  scriptDir: '/share/users/zengxin/data/AI_tools/scripts/biophi/20260707_biophi_V5_1',
  condaProfile: '/share/software/miniforge3/etc/profile.d/conda.sh',
  envAntibody: 'antibody',
  envProgen: 'progen',
  envAda: 'netMHCIIpan',
  envBiophi: 'biophi',
  oasisDb: '/share/users/zengxin/data/public_db/biophi/OASis_9mers_v1.db',
  imgtDbDir: '/share/users/zengxin/data/public_db/IMGT_germline/',
  cpuPartition: 'cpu',
  cooldownSeconds: 15,
};

export function resolveTargetParams(
  antibodyType: AntibodyType,
  vhhPreset: TargetPipelineParams,
  vhvlPreset: TargetPipelineParams,
  overrides?: Partial<TargetPipelineParams>
): TargetPipelineParams {
  const base = antibodyType === 'VHH' ? vhhPreset : vhvlPreset;
  return { ...base, ...(overrides || {}) };
}

export function loadSavedSettings(): ToolchainSettings {
  try {
    const raw = localStorage.getItem('abhumanize_toolchain_settings');
    if (raw) {
      const parsed = JSON.parse(raw);
      return { ...DEFAULT_TOOLCHAIN_SETTINGS, ...parsed };
    }
  } catch {
    // ignore storage errors
  }
  return { ...DEFAULT_TOOLCHAIN_SETTINGS };
}

export function saveSettings(settings: ToolchainSettings): void {
  try {
    const { sshPass: _omitted, ...safeSettings } = settings;
    localStorage.setItem('abhumanize_toolchain_settings', JSON.stringify(safeSettings));
  } catch {
    // ignore storage errors
  }
}

export function loadSavedPresets(): { vhh: TargetPipelineParams; vhvl: TargetPipelineParams } {
  try {
    const raw = localStorage.getItem('abhumanize_presets');
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        vhh: { ...DEFAULT_VHH_PARAMS, ...(parsed.vhh || {}) },
        vhvl: { ...DEFAULT_VHVL_PARAMS, ...(parsed.vhvl || {}) },
      };
    }
  } catch {
    // ignore
  }
  return {
    vhh: { ...DEFAULT_VHH_PARAMS },
    vhvl: { ...DEFAULT_VHVL_PARAMS },
  };
}

export function savePresets(vhh: TargetPipelineParams, vhvl: TargetPipelineParams): void {
  try {
    localStorage.setItem('abhumanize_presets', JSON.stringify({ vhh, vhvl }));
  } catch {
    // ignore
  }
}
