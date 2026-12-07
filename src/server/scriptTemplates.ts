import { TargetPipelineParams, ToolchainSettings } from '../types';

/**
 * Safely quotes any string for POSIX bash single-quoted assignment.
 */
export function bashQuote(value: string): string {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

function clampInt(val: unknown, fallback: number, min: number, max: number): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function clampFloat(val: unknown, fallback: number, min: number, max: number): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function optionalFloat(val: unknown, min: number, max: number): string {
  if (val === null || val === undefined || val === '') return '';
  const n = Number(val);
  if (!Number.isFinite(n)) return '';
  return String(Math.max(min, Math.min(max, n)));
}

const VALID_RUN_TYPES = new Set(['k_point_explore', 'single', 'combination', 'single_combination']);
const VALID_MODES = new Set(['all', 'both', 'dot', 'plus']);
const VALID_STRATEGIES = new Set(['fresh', 'shared']);

export function assertSafeIdentifier(val: string, fieldName: string): string {
  const trimmed = String(val || '').trim();
  if (!trimmed || trimmed.includes('..') || trimmed.startsWith('-') || !/^[A-Za-z0-9._-]+$/.test(trimmed)) {
    throw new Error(`Invalid ${fieldName}: "${trimmed}"`);
  }
  return trimmed;
}

export function assertSafeRemotePath(val: string, fieldName: string): string {
  const trimmed = String(val || '').trim();
  if (!trimmed || !trimmed.startsWith('/') || trimmed.includes('..') || !/^\/[A-Za-z0-9._/@+\-]+$/.test(trimmed)) {
    throw new Error(`Invalid remote path for ${fieldName}: "${trimmed}"`);
  }
  return trimmed.replace(/\/+$/, '') || '/';
}

export function assertSafeToken(val: string, fieldName: string): string {
  const trimmed = String(val || '').trim();
  if (!trimmed || !/^[A-Za-z0-9._:,\-]+$/.test(trimmed)) {
    throw new Error(`Invalid value for ${fieldName}: "${trimmed}"`);
  }
  return trimmed;
}

/**
 * Generates per-target pipeline.env placed inside ${batchPath}/Targets/${PREFIX}/pipeline.env
 * so each target (VHH or VHVL, with optional per-target overrides) drives the unified script cleanly.
 */
export function generateTargetPipelineEnv(
  params: TargetPipelineParams,
  toolchain: ToolchainSettings,
  antibodyType: 'VHH' | 'VHVL'
): string {
  const s1RunType = VALID_RUN_TYPES.has(params.s1RunType) ? params.s1RunType : 'k_point_explore';
  const s1Mode = VALID_MODES.has(params.s1Mode) ? params.s1Mode : 'all';
  const s3MsaStrategy = VALID_STRATEGIES.has(params.s3MsaStrategy) ? params.s3MsaStrategy : 'fresh';

  const progenModel = assertSafeRemotePath(params.s4ProgenModel, 's4ProgenModel');
  const progenDevice = assertSafeToken(params.s4ProgenDevice, 's4ProgenDevice');
  const scriptDir = assertSafeRemotePath(toolchain.scriptDir, 'scriptDir');
  const condaProfile = assertSafeRemotePath(toolchain.condaProfile, 'condaProfile');
  const oasisDb = assertSafeRemotePath(toolchain.oasisDb, 'oasisDb');
  const imgtDbDir = assertSafeRemotePath(toolchain.imgtDbDir, 'imgtDbDir');
  const cpuPartition = assertSafeToken(toolchain.cpuPartition, 'cpuPartition');
  const envAntibody = assertSafeToken(toolchain.envAntibody, 'envAntibody');
  const envProgen = assertSafeToken(toolchain.envProgen, 'envProgen');
  const envAda = assertSafeToken(toolchain.envAda, 'envAda');
  const envBiophi = assertSafeToken(toolchain.envBiophi, 'envBiophi');

  const lines = [
    '# Auto-generated per-target pipeline configuration (AbHumanize Studio)',
    `ANTIBODY_TYPE=${bashQuote(antibodyType)}`,
    `SCRIPT_DIR=${bashQuote(scriptDir)}`,
    `CONDA_PROFILE=${bashQuote(condaProfile)}`,
    `OASIS_DB=${bashQuote(oasisDb)}`,
    `IMGT_DB_DIR=${bashQuote(imgtDbDir + '/')}`,
    `CPU_PARTITION=${bashQuote(cpuPartition)}`,
    `ENV_ANTIBODY=${bashQuote(envAntibody)}`,
    `ENV_PROGEN=${bashQuote(envProgen)}`,
    `ENV_ADA=${bashQuote(envAda)}`,
    `ENV_BIOPHI=${bashQuote(envBiophi)}`,
    `BASELINE_CPUS=${clampInt(params.baselineCpus, 16, 1, 128)}`,
    `THREADS=${clampInt(params.threads, 64, 1, 256)}`,
    '',
    '# Stage 1 (01_generate_combinations.py)',
    `S1_RUN_TYPE=${bashQuote(s1RunType)}`,
    `S1_MAX_K=${clampInt(params.s1MaxK, 1, 1, 5)}`,
    `S1_MODE=${bashQuote(s1Mode)}`,
    `S1_LIMIT=${clampInt(params.s1Limit, 500, 1, 100000)}`,
    '',
    '# Stage 2 (06_pareto_recombination.py)',
    `S2_MAX_VH=${clampInt(params.s2MaxVh, antibodyType === 'VHH' ? 11 : 7, 0, 50)}`,
    `S2_MAX_VL=${clampInt(params.s2MaxVl, antibodyType === 'VHH' ? 1 : 7, 0, 50)}`,
    `S2_MIN_MUTS=${clampInt(params.s2MinMuts, antibodyType === 'VHH' ? 3 : 1, 1, 50)}`,
    `S2_MAX_MUTS=${clampInt(params.s2MaxMuts, antibodyType === 'VHH' ? 11 : 12, 1, 50)}`,
    `S2_MAX_CLINICAL_CANDIDATES=${clampInt(params.s2MaxClinicalCandidates, 150000, 10, 5000000)}`,
    `S2_SWEET_SPOT_K=${clampInt(params.s2SweetSpotK, -1, -1, 50)}`,
    `S2_GAUSSIAN_SIGMA=${clampFloat(params.s2GaussianSigma, 2.0, 0.1, 20.0)}`,
    `S2_MIN_AF3_SCORE=${clampFloat(params.s2MinAf3Score, 0.1, 0.0, 1.0)}`,
    `S2_MC_LIMIT=${clampInt(params.s2McLimit, 15000000, 10000, 500000000)}`,
    `S2_DISABLE_GLYCO_FILTER=${params.s2DisableGlycoFilter ? '1' : '0'}`,
    `S2_MAX_VH_INSTABILITY=${bashQuote(optionalFloat(params.s2MaxVhInstability, 0, 200))}`,
    `S2_MAX_VL_INSTABILITY=${bashQuote(optionalFloat(params.s2MaxVlInstability, 0, 200))}`,
    `S2_MIN_VH_PI=${bashQuote(optionalFloat(params.s2MinVhPi, 0, 14))}`,
    `S2_MAX_VH_PI=${bashQuote(optionalFloat(params.s2MaxVhPi, 0, 14))}`,
    `S2_MIN_VL_PI=${bashQuote(optionalFloat(params.s2MinVlPi, 0, 14))}`,
    `S2_MAX_VL_PI=${bashQuote(optionalFloat(params.s2MaxVlPi, 0, 14))}`,
    '',
    '# Stage 3 (08_elite_selector.py & AF3 MSA Strategy)',
    `S3_MSA_STRATEGY=${bashQuote(s3MsaStrategy)}`,
    `S3_TOP_N=${clampInt(params.s3TopN, 1000, 5, 50000)}`,
    `S3_SWEET_SPOT_K=${clampInt(params.s3SweetSpotK, -1, -1, 50)}`,
    `S3_GAUSSIAN_SIGMA=${clampFloat(params.s3GaussianSigma, 2.0, 0.1, 20.0)}`,
    `S3_MIN_AF3_SCORE=${clampFloat(params.s3MinAf3Score, 0.1, 0.0, 1.0)}`,
    '',
    '# Stage 4 (14_stage4a_progen2.py & 15_stage4b_netmhciipan.py)',
    `S4_PROGEN_MODEL=${bashQuote(progenModel)}`,
    `S4_PROGEN_DEVICE=${bashQuote(progenDevice)}`,
    `S4_ADA_WORKERS=${clampInt(params.s4AdaWorkers, 15, 1, 128)}`,
    '',
    '# Stage 5 (17_final_candidates_selector.py)',
    `S5_TOP_K=${clampInt(params.s5TopK, 1000, 1, 10000)}`,
    `S5_SWEET_SPOT_K=${clampInt(params.s5SweetSpotK, -1, -1, 50)}`,
    `S5_GAUSSIAN_SIGMA=${clampFloat(params.s5GaussianSigma, 1.5, 0.1, 20.0)}`,
    '',
  ];
  return lines.join('\n');
}

export interface OrderedBatchTarget {
  prefix: string;
  antibodyType: 'VHH' | 'VHVL';
}

/**
 * Generates strictly sequential batch_run_all.sh with explicit priority target ordering,
 * automatic VHH / VHVL routing to run_ultimate_pipeline_full_VHH.sh vs run_ultimate_pipeline_full_VHVL.sh,
 * dual Word report skip detection, per-target fault isolation, and cooldown.
 */
export function generateBatchDispatcherScript(
  batchPath: string,
  orderedTargets: Array<string | OrderedBatchTarget>,
  cooldownSeconds: number
): string {
  const safeBatchPath = assertSafeRemotePath(batchPath, 'batchPath');
  const safeCooldown = clampInt(cooldownSeconds, 15, 0, 600);
  const safeEntries = orderedTargets
    .map((entry) => {
      if (typeof entry === 'string') {
        const p = assertSafeIdentifier(entry, 'prefix');
        return `  ${bashQuote(`${p}|AUTO`)}`;
      }
      const p = assertSafeIdentifier(entry.prefix, 'prefix');
      const t = entry.antibodyType === 'VHH' ? 'VHH' : 'VHVL';
      return `  ${bashQuote(`${p}|${t}`)}`;
    })
    .join('\n');

  return `#!/bin/bash
# ====================================================================================================
# Antibody Humanization Sequential Batch Dispatcher (V16.0 Dual-Modality VHH/VHVL Auto-Router)
# Mode: STRICTLY SEQUENTIAL (单一总控顺序调度，按靶点模态自动调用 VHH 或 VHVL 专用主脚本)
# ====================================================================================================
set -euo pipefail
export PYTHONWARNINGS="ignore::FutureWarning"

WORKSPACE_DIR=${bashQuote(safeBatchPath)}
TARGETS_DIR="\${WORKSPACE_DIR}/Targets"
PIPELINE_ENGINE_VHH="\${WORKSPACE_DIR}/run_ultimate_pipeline_full_VHH.sh"
PIPELINE_ENGINE_VHVL="\${WORKSPACE_DIR}/run_ultimate_pipeline_full_VHVL.sh"
COOLDOWN_SECONDS=${safeCooldown}

ORDERED_TARGETS=(
${safeEntries}
)

log_info()    { echo "[$(date +'%Y-%m-%d %H:%M:%S')] INFO: $1"; }
log_success() { echo "[$(date +'%Y-%m-%d %H:%M:%S')] SUCCESS: $1"; }
log_warn()    { echo "[$(date +'%Y-%m-%d %H:%M:%S')] WARN: $1"; }
log_error()   { echo "[$(date +'%Y-%m-%d %H:%M:%S')] ERROR: $1"; }

echo "========================================================================================="
echo " 启动顺序批处理总控引擎 (Sequential Dual-Modality Batch Dispatcher)"
echo "========================================================================================="
log_info "工作主目录 : \${WORKSPACE_DIR}"
log_info "靶点目录   : \${TARGETS_DIR}"
log_info "VHH 主脚本 : \${PIPELINE_ENGINE_VHH}"
log_info "VHVL主脚本 : \${PIPELINE_ENGINE_VHVL}"
log_info "调度模式   : Strictly Sequential (逐个顺序执行，互不争抢 GPU)"
log_info "批间冷却   : \${COOLDOWN_SECONDS}s"

if [ ! -f "$PIPELINE_ENGINE_VHH" ] && [ ! -f "$PIPELINE_ENGINE_VHVL" ]; then
    log_error "未找到底层主控管线脚本 -> $PIPELINE_ENGINE_VHH / $PIPELINE_ENGINE_VHVL"
    exit 1
fi

# 并发互斥锁：防止同一批次被重复启动两个顺序总控进程
LOCK_FILE="\${WORKSPACE_DIR}/.batch_runner.lock"
if command -v flock >/dev/null 2>&1; then
    exec 9>"$LOCK_FILE"
    if ! flock -n 9; then
        log_error "检测到该批次已有正在运行的顺序调度进程 (lock: \${LOCK_FILE})，本次重复启动已安全退出。"
        exit 1
    fi
fi

# 支持通过命令行传入单个 PREFIX 仅续传该靶点
ONLY_PREFIX="\${1:-}"

GLOBAL_START_TS=$(date +%s)
TOTAL_TARGETS=\${#ORDERED_TARGETS[@]}
CURRENT_INDEX=0
SUCCESS_COUNT=0
FAIL_COUNT=0
SKIP_COUNT=0

for ENTRY in "\${ORDERED_TARGETS[@]}"; do
    PREFIX="\${ENTRY%%|*}"
    DECLARED_TYPE="\${ENTRY##*|}"

    if [ -n "$ONLY_PREFIX" ] && [ "$PREFIX" != "$ONLY_PREFIX" ]; then
        continue
    fi

    txt_file="\${TARGETS_DIR}/\${PREFIX}.txt"
    if [ ! -f "$txt_file" ]; then
        log_warn "未找到输入文件 \${txt_file}，跳过。"
        continue
    fi

    # 若未显式声明模态，自动根据输入文件是否含 VL 块判定 VHH / VHVL
    TARGET_TYPE="$DECLARED_TYPE"
    if [ "$TARGET_TYPE" != "VHH" ] && [ "$TARGET_TYPE" != "VHVL" ]; then
        if grep -q " VL" "$txt_file" 2>/dev/null; then
            TARGET_TYPE="VHVL"
        else
            TARGET_TYPE="VHH"
        fi
    fi

    if [ "$TARGET_TYPE" == "VHH" ]; then
        PIPELINE_ENGINE="$PIPELINE_ENGINE_VHH"
    else
        PIPELINE_ENGINE="$PIPELINE_ENGINE_VHVL"
    fi

    if [ ! -f "$PIPELINE_ENGINE" ]; then
        log_error "靶点 [ \${PREFIX} ] (\${TARGET_TYPE}) 所需主脚本缺失 -> \${PIPELINE_ENGINE}"
        FAIL_COUNT=$((FAIL_COUNT + 1))
        continue
    fi

    CURRENT_INDEX=$((CURRENT_INDEX + 1))
    echo ""
    echo ">>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>"
    echo "▶ [顺序进度: \${CURRENT_INDEX}/\${TOTAL_TARGETS}] 处理靶点家族: [ \${PREFIX} ] | 模态: [ \${TARGET_TYPE} ]"
    echo ">>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>"

    TARGET_WORKSPACE="\${TARGETS_DIR}/\${PREFIX}"
    mkdir -p "$TARGET_WORKSPACE"
    STATE_FILE="\${TARGET_WORKSPACE}/.target_state"

    # 兼容检测两种 Word 报告命名，防止重复计算
    EXPECTED_REPORT_A="\${TARGET_WORKSPACE}/\${PREFIX}_Humanization_Report.docx"
    EXPECTED_REPORT_B="\${TARGET_WORKSPACE}/\${PREFIX}_antibody_humanization_report.docx"
    if [ -s "$EXPECTED_REPORT_A" ] || [ -s "$EXPECTED_REPORT_B" ]; then
        echo "COMPLETED" > "$STATE_FILE" 2>/dev/null || true
        log_success "SKIP: 探测到已完成 Word 报告，自动跳过靶点 [ \${PREFIX} ]。"
        SKIP_COUNT=$((SKIP_COUNT + 1))
        continue
    fi

    TARGET_START_TS=$(date +%s)
    echo "RUNNING" > "$STATE_FILE" 2>/dev/null || true
    cp "$txt_file" "\${TARGET_WORKSPACE}/input.txt"
    log_info "沙盒构建完成: \${TARGET_WORKSPACE}"
    log_info "路由主脚本  : $(basename "$PIPELINE_ENGINE")"
    log_info "复现指令    : cd \${TARGET_WORKSPACE} && bash \${PIPELINE_ENGINE} \"input.txt\" \"\${PREFIX}\""

    set +e
    (
        cd "$TARGET_WORKSPACE"
        bash "$PIPELINE_ENGINE" "input.txt" "\${PREFIX}"
    )
    PIPELINE_EXIT_CODE=$?
    set -e

    TARGET_END_TS=$(date +%s)
    TARGET_DURATION=$((TARGET_END_TS - TARGET_START_TS))
    FORMATTED_TIME=$(printf '%02dh:%02dm:%02ds' $((TARGET_DURATION/3600)) $((TARGET_DURATION%3600/60)) $((TARGET_DURATION%60)))

    if [ $PIPELINE_EXIT_CODE -eq 0 ]; then
        echo "COMPLETED" > "$STATE_FILE" 2>/dev/null || true
        log_success "靶点 [ \${PREFIX} ] (\${TARGET_TYPE}) 处理圆满完成！(耗时: \${FORMATTED_TIME})"
        SUCCESS_COUNT=$((SUCCESS_COUNT + 1))
    else
        echo "FAILED:\${PIPELINE_EXIT_CODE}" > "$STATE_FILE" 2>/dev/null || true
        log_error "靶点 [ \${PREFIX} ] (\${TARGET_TYPE}) 故障熔断 (Exit Code: \${PIPELINE_EXIT_CODE}，耗时: \${FORMATTED_TIME})，故障已隔离。"
        FAIL_COUNT=$((FAIL_COUNT + 1))
    fi

    if [ -z "$ONLY_PREFIX" ] && [ "$CURRENT_INDEX" -lt "$TOTAL_TARGETS" ] && [ "$COOLDOWN_SECONDS" -gt 0 ]; then
        log_info "顺序冷却 \${COOLDOWN_SECONDS} 秒，释放存储与 Slurm GPU/I/O 句柄..."
        sleep "$COOLDOWN_SECONDS"
    fi
done

GLOBAL_END_TS=$(date +%s)
GLOBAL_DURATION=$((GLOBAL_END_TS - GLOBAL_START_TS))
FORMATTED_GLOBAL=$(printf '%02dh:%02dm:%02ds' $((GLOBAL_DURATION/3600)) $((GLOBAL_DURATION%3600/60)) $((GLOBAL_DURATION%60)))

echo ""
echo "========================================================================================="
echo " 顺序批处理总控总结 | 完成时间: $(date +'%Y-%m-%d %H:%M:%S') | 总耗时: \${FORMATTED_GLOBAL}"
echo " 成功: \${SUCCESS_COUNT} | 跳过: \${SKIP_COUNT} | 失败: \${FAIL_COUNT}"
echo "========================================================================================="
`;
}

/**
 * Generates official modality-specific run_ultimate_pipeline_full_VHH.sh or
 * run_ultimate_pipeline_full_VHVL.sh aligned 1:1 with user's production scripts
 * while supporting optional per-target ./pipeline.env overrides.
 */
export function generatePipelineScriptForModality(
  toolchain: ToolchainSettings,
  modality: 'VHH' | 'VHVL'
): string {
  const defaultScriptDir = assertSafeRemotePath(toolchain.scriptDir, 'scriptDir');
  const defaultCondaProfile = assertSafeRemotePath(toolchain.condaProfile, 'condaProfile');
  const defaultOasisDb = assertSafeRemotePath(toolchain.oasisDb, 'oasisDb');
  const defaultImgtDbDir = assertSafeRemotePath(toolchain.imgtDbDir, 'imgtDbDir');
  const defaultCpuPartition = assertSafeToken(toolchain.cpuPartition, 'cpuPartition');

  const isVhh = modality === 'VHH';
  const defMaxVh = isVhh ? 11 : 7;
  const defMaxVl = isVhh ? 1 : 7;
  const defMinMuts = isVhh ? 3 : 1;
  const defMaxMuts = isVhh ? 11 : 12;

  return `#!/bin/bash
# ====================================================================================================
# AI-Driven Antibody Humanization Ultimate Pipeline (V17.8 ${modality} Production Edition)
# 严格对齐 run_ultimate_pipeline_full_${modality}.sh 逻辑与目录结构，支持可选 ./pipeline.env 单靶点覆写
# ====================================================================================================
set -euo pipefail
ulimit -n 1048576 || true

if [ -z "\${1:-}" ]; then echo "[ERROR] 必须提供输入文本文件！"; exit 1; fi

# 1. 加载单靶点参数配置 (若存在 ./pipeline.env)
if [ -f "./pipeline.env" ]; then
    # shellcheck disable=SC1091
    source "./pipeline.env"
fi

# 2. ${modality} 专用官方默认参数 (可通过 ./pipeline.env 覆写)
ANTIBODY_TYPE="\${ANTIBODY_TYPE:-${modality}}"
SCRIPT_DIR="\${SCRIPT_DIR:-${defaultScriptDir}}"
CONDA_PROFILE="\${CONDA_PROFILE:-${defaultCondaProfile}}"
OASIS_DB="\${OASIS_DB:-${defaultOasisDb}}"
IMGT_DB_DIR="\${IMGT_DB_DIR:-${defaultImgtDbDir}/}"
CPU_PARTITION="\${CPU_PARTITION:-${defaultCpuPartition}}"
ENV_ANTIBODY="\${ENV_ANTIBODY:-antibody}"
ENV_PROGEN="\${ENV_PROGEN:-progen}"
ENV_ADA="\${ENV_ADA:-netMHCIIpan}"
ENV_BIOPHI="\${ENV_BIOPHI:-biophi}"
BASELINE_CPUS="\${BASELINE_CPUS:-16}"
THREADS="\${THREADS:-64}"

S1_RUN_TYPE="\${S1_RUN_TYPE:-k_point_explore}"
S1_MAX_K="\${S1_MAX_K:-1}"
S1_MODE="\${S1_MODE:-all}"
S1_LIMIT="\${S1_LIMIT:-500}"

S2_MAX_VH="\${S2_MAX_VH:-${defMaxVh}}"
S2_MAX_VL="\${S2_MAX_VL:-${defMaxVl}}"
S2_MIN_MUTS="\${S2_MIN_MUTS:-${defMinMuts}}"
S2_MAX_MUTS="\${S2_MAX_MUTS:-${defMaxMuts}}"
S2_MAX_CLINICAL_CANDIDATES="\${S2_MAX_CLINICAL_CANDIDATES:-150000}"
S2_SWEET_SPOT_K="\${S2_SWEET_SPOT_K:--1}"
S2_GAUSSIAN_SIGMA="\${S2_GAUSSIAN_SIGMA:-2}"
S2_MIN_AF3_SCORE="\${S2_MIN_AF3_SCORE:-0.10}"
S2_MC_LIMIT="\${S2_MC_LIMIT:-15000000}"
S2_DISABLE_GLYCO_FILTER="\${S2_DISABLE_GLYCO_FILTER:-0}"
S2_MAX_VH_INSTABILITY="\${S2_MAX_VH_INSTABILITY:-}"
S2_MAX_VL_INSTABILITY="\${S2_MAX_VL_INSTABILITY:-}"
S2_MIN_VH_PI="\${S2_MIN_VH_PI:-}"
S2_MAX_VH_PI="\${S2_MAX_VH_PI:-}"
S2_MIN_VL_PI="\${S2_MIN_VL_PI:-}"
S2_MAX_VL_PI="\${S2_MAX_VL_PI:-}"

S3_MSA_STRATEGY="\${S3_MSA_STRATEGY:-fresh}"
S3_TOP_N="\${S3_TOP_N:-1000}"
S3_SWEET_SPOT_K="\${S3_SWEET_SPOT_K:--1}"
S3_GAUSSIAN_SIGMA="\${S3_GAUSSIAN_SIGMA:-2}"
S3_MIN_AF3_SCORE="\${S3_MIN_AF3_SCORE:-0.10}"

S4_PROGEN_MODEL="\${S4_PROGEN_MODEL:-/share/users/\${USER}/data/public_db/checkpoints/progen/progen2-medium}"
S4_PROGEN_DEVICE="\${S4_PROGEN_DEVICE:-cuda:0}"
S4_ADA_WORKERS="\${S4_ADA_WORKERS:-15}"

S5_TOP_K="\${S5_TOP_K:-1000}"
S5_SWEET_SPOT_K="\${S5_SWEET_SPOT_K:--1}"
S5_GAUSSIAN_SIGMA="\${S5_GAUSSIAN_SIGMA:-1.5}"

LOCAL_PREFIX="/home/\${USER}"
SHARE_PREFIX="/share/users/\${USER}"

to_share_path() {
    local input_path="$1"
    local abs_path
    if [[ "$input_path" = /* ]]; then abs_path="$input_path"
    else abs_path="$(pwd)/$input_path"; fi
    if [[ "$abs_path" == "$LOCAL_PREFIX"* ]]; then echo "\${abs_path/$LOCAL_PREFIX/$SHARE_PREFIX}"
    else echo "$abs_path"; fi
}

INPUT_FILE=$(to_share_path "$1")
PROJECT_PREFIX="\${2:-$(basename "$(pwd)")}"

LOG_DIR=$(to_share_path "./\${PROJECT_PREFIX}_logs")
mkdir -p "$LOG_DIR"
LOG_FILE="\${LOG_DIR}/pipeline_audit_trail_$(date +'%Y%m%d_%H%M%S').log"
SBATCH_SCRIPT="\${SCRIPT_DIR}/20260206_5_af3_slurm_template.sbatch"

log_info()  { echo "[$(date +'%Y-%m-%d %H:%M:%S')] [INFO] $1"; }
log_warn()  { echo "[$(date +'%Y-%m-%d %H:%M:%S')] [WARN] $1"; }
log_error() { echo "[$(date +'%Y-%m-%d %H:%M:%S')] [ERROR] $1"; exit 1; }

format_time() {
    local t=$1
    printf '%02dh:%02dm:%02ds' $((t/3600)) $((t%3600/60)) $((t%60))
}

log_header() {
    echo ""
    echo "========================================================================================"
    echo " [STAGE] $1"
    echo "========================================================================================"
}

run_step() {
    local step_desc="$1"
    local cmd="$2"
    local sleep_time="\${3:-3}"
    local start_str=$(date +'%Y-%m-%d %H:%M:%S')
    local start_ts=$(date +%s)
    local current_env="\${CONDA_DEFAULT_ENV:-System_Base}"

    echo ""
    echo "▶▶▶ [启动阶段]: \${step_desc}"
    echo "[运行环境]: conda activate \${current_env}"
    echo "[开始时间]: \${start_str}"
    echo "[审计命令]: \${cmd}"
    echo "----------------------------------------------------------------------------------------"

    eval "$cmd"

    local end_ts=$(date +%s)
    local duration=$((end_ts - start_ts))
    echo "----------------------------------------------------------------------------------------"
    echo "[阶段完成] 结束时间: $(date +'%Y-%m-%d %H:%M:%S') | 耗时: $(format_time "$duration")"
    if [ "$sleep_time" -gt 0 ]; then sleep "$sleep_time"; fi
}

skip_if_done() {
    if [ -s "$1" ]; then
        echo "[断点续传] 锚点存在: $1 -> 跳过阶段: [$2]"
        return 0
    else
        return 1
    fi
}

wait_af3_jobs() {
    local input_dir="$1"
    local desc="$2"
    local start_ts=$(date +%s)

    log_info "[AF3 雷达] 扫描目录 \${input_dir} (\${desc})..."
    local sample_json=$(ls "$input_dir"/*.json 2>/dev/null | head -n 1 || true)
    if [ -z "$sample_json" ]; then
        log_warn "目录内未发现 JSON，雷达退出。"
        return 0
    fi

    local target_id=$(basename "$sample_json" | awk -F'_' '{print $2"_"$3}')
    log_info "[AF3 雷达] 锁定队列标识: [\${target_id}]，开始巡航..."

    while true; do
        local pending=$(squeue -h -u "$USER" -o "%j" 2>/dev/null | grep -E "^(AF3MSA_|AF3Fold_)" | grep "\${target_id}" -c || true)
        if [ "$pending" -eq 0 ]; then
            local dur=$(( $(date +%s) - start_ts ))
            log_info "[AF3 雷达] 全部阵列计算完成！耗时: $(format_time "$dur")"
            break
        fi
        echo "   [$(date +'%H:%M:%S')] Slurm 队列剩余任务数: \${pending}"
        sleep 60
    done
}

S1_AF3_INPUT_DIR=$(to_share_path "./stage1_af3_json")
S1_AF3_RESULT_DIR=$(to_share_path "./stage1_af3_json/result")
S1_FINAL_PDB_DIR=$(to_share_path "./stage1_af3_final_pdb")
S1_COMBINATIONS_CSV=$(to_share_path "./stage1_antibody_combinations.csv")
S1_REPORT_TXT=$(to_share_path "./stage1_antibody_analysis_report_final.txt")
S1_FINAL_REPORT_CSV=$(to_share_path "./stage1_af3_structure_analysis.csv")

S2_AF3_INPUT_DIR=$(to_share_path "./stage2_af3_json")
S2_AF3_RESULT_DIR=$(to_share_path "./stage2_af3_json/result")
S2_FINAL_PDB_DIR=$(to_share_path "./stage2_af3_final_pdb")
S2_COMBINATIONS_CSV=$(to_share_path "./stage2_antibody_combinations.csv")
S2_FINAL_REPORT_CSV=$(to_share_path "./stage2_af3_structure_analysis.csv")

S3_AF3_INPUT_DIR=$(to_share_path "./stage3_af3_json")
S3_AF3_RESULT_DIR=$(to_share_path "./stage3_af3_json/result")
S3_FINAL_PDB_DIR=$(to_share_path "./stage3_af3_final_pdb")
S3_STAGE3_CSV=$(to_share_path "./stage3_elite_300.csv")
S3_AF3_FASTA_DIR=$(to_share_path "./stage3_af3_fasta")
S3_AF3_MERGED_FASTA=$(to_share_path "./stage3_af3_merged.fasta")
S3_FINAL_REPORT_CSV=$(to_share_path "./stage3_af3_structure_analysis.csv")

S4_PROGEN_CSV=$(to_share_path "./stage4a_progen2.csv")
S4_ADA_CSV=$(to_share_path "./stage4b_ada.csv")
S4_BIOPHI_XLSX=$(to_share_path "./stage4c_biophi_oasis.xlsx")
S4_BIOPHI_CSV=$(to_share_path "./stage4c_biophi_oasis.csv")

ULTIMATE_REPORT_EXCEL=$(to_share_path "./\${PROJECT_PREFIX}_ultimate_af3_full_report.csv")
DASHBOARD_FILE="\${ULTIMATE_REPORT_EXCEL/.csv/_dashboard.csv}"
FINAL_TOP_REPORT=$(to_share_path "./\${PROJECT_PREFIX}_top_dreamteam_report.csv")
FINAL_TOP_FASTA=$(to_share_path "./\${PROJECT_PREFIX}_top_dreamteam_for_synthesis.fasta")
FINAL_WORD_REPORT=$(to_share_path "./\${PROJECT_PREFIX}_Humanization_Report.docx")

run_pipeline_main() {
    local GLOBAL_START_TS=$(date +%s)
    # shellcheck disable=SC1090
    source "$CONDA_PROFILE"

    log_info "启动抗体人源化全链路 [ \${PROJECT_PREFIX} ] | 类型: \${ANTIBODY_TYPE:-AUTO} | S3策略: \${S3_MSA_STRATEGY}"

    # ==================== STAGE 1 ====================
    log_header "STAGE 1: 全景探索与 AF3 物理初筛"
    conda activate "$ENV_ANTIBODY"

    if ! skip_if_done "\${S1_COMBINATIONS_CSV}" "Step 1.1: 生成全景探索 JSON"; then
        local S1_EXTRA=""
        if [ "$S1_RUN_TYPE" == "k_point_explore" ]; then
            S1_EXTRA="--max_k \${S1_MAX_K}"
        elif [ "$S1_RUN_TYPE" == "single_combination" ]; then
            S1_EXTRA="--limit \${S1_LIMIT} --sites_file stage1_selected_sites.txt"
        else
            S1_EXTRA="--limit \${S1_LIMIT}"
        fi
        run_step "Step 1.1: 启动 01 脚本生成 AF3 JSON 序列库" \\
            "python \${SCRIPT_DIR}/01_generate_combinations.py \\"$INPUT_FILE\\" --mode \${S1_MODE} --run_type \${S1_RUN_TYPE} \${S1_EXTRA}" 3
    fi

    if ! skip_if_done "\${S1_AF3_INPUT_DIR}/.done_1_2_msa_hijack" "Step 1.2: 双基线先遣与 MSA 资产窃取"; then
        mkdir -p "$S1_AF3_RESULT_DIR"
        local S1_HUM_JSON=$(ls "\${S1_AF3_INPUT_DIR}"/*_VH_Humanized_Original_VL_Humanized_Original.json 2>/dev/null | head -n 1 || true)
        local S1_MUR_JSON=$(ls "\${S1_AF3_INPUT_DIR}"/*_Parental_Murine.json 2>/dev/null | head -n 1 || true)
        local HUM_DATA_JSON=""
        local MUR_DATA_JSON=""

        if [ -n "$S1_HUM_JSON" ]; then
            local HUM_NAME="$(basename "$S1_HUM_JSON" .json)"
            HUM_DATA_JSON="\${S1_AF3_RESULT_DIR}/\${HUM_NAME}/\${HUM_NAME}_data.json"
            if [ ! -f "$HUM_DATA_JSON" ]; then
                log_info "[先遣] 提交人源化基线至 CPU 提取 MSA..."
                sbatch --parsable --job-name="AF3MSA_\${HUM_NAME}" --partition="\${CPU_PARTITION}" --cpus-per-task="\${BASELINE_CPUS}" "$SBATCH_SCRIPT" "preprocess" "$S1_HUM_JSON" "$S1_AF3_RESULT_DIR"
            fi
        fi

        if [ -n "$S1_MUR_JSON" ]; then
            local MUR_NAME="$(basename "$S1_MUR_JSON" .json)"
            MUR_DATA_JSON="\${S1_AF3_RESULT_DIR}/\${MUR_NAME}/\${MUR_NAME}_data.json"
            if [ ! -f "$MUR_DATA_JSON" ]; then
                log_info "[先遣] 提交母本野生型至 CPU 提取 MSA..."
                sbatch --parsable --job-name="AF3MSA_\${MUR_NAME}" --partition="\${CPU_PARTITION}" --cpus-per-task="\${BASELINE_CPUS}" "$SBATCH_SCRIPT" "preprocess" "$S1_MUR_JSON" "$S1_AF3_RESULT_DIR"
            fi
        fi

        log_info "等待双基线特征文件落盘..."
        local MAX_RETRIES=120
        local LOOP_COUNT=0
        while true; do
            local all_done=true
            if [ -n "$HUM_DATA_JSON" ] && [ ! -f "$HUM_DATA_JSON" ]; then all_done=false; fi
            if [ -n "$MUR_DATA_JSON" ] && [ ! -f "$MUR_DATA_JSON" ]; then all_done=false; fi
            if $all_done; then break; fi
            sleep 30
            LOOP_COUNT=$((LOOP_COUNT + 1))
            if [ $LOOP_COUNT -ge $MAX_RETRIES ]; then log_error "等待双基线特征构建超时！"; fi
        done

        if [ -n "$S1_HUM_JSON" ] && [ -f "$HUM_DATA_JSON" ]; then
            run_step "Step 1.2.1: 激活 08b 批量特征伪造引擎" \\
                "python \${SCRIPT_DIR}/08b_batch_msa_hijacker.py \\"$S1_HUM_JSON\\" \\"$HUM_DATA_JSON\\" \\"$S1_AF3_INPUT_DIR\\" \\"$S1_AF3_RESULT_DIR\\"" 3
        else
            log_warn "未找到 Humanized_Original 基线，退化为常规并发调度。"
        fi
        touch "\${S1_AF3_INPUT_DIR}/.done_1_2_msa_hijack"
    fi

    if ! skip_if_done "\${S1_AF3_RESULT_DIR}/.done_1_3_af3" "Step 1.3: AF3 阵列预测"; then
        run_step "Step 1.3: 呼叫 09 调度中枢，投递 S1 JSON 至 GPU" \\
            "bash \${SCRIPT_DIR}/09_submit_af3_cluster.sh \\"$S1_AF3_INPUT_DIR\\"" 5
        wait_af3_jobs "$S1_AF3_INPUT_DIR" "Stage 1 AF3"
        touch "\${S1_AF3_RESULT_DIR}/.done_1_3_af3"
    fi

    if ! skip_if_done "$S1_FINAL_REPORT_CSV" "Step 1.4: Stage 1 结构解析"; then
        mkdir -p "$S1_FINAL_PDB_DIR"
        run_step "Step 1.4.1: 解析 AF3 S1 结果 (CIF -> PDB)" \\
            "python \${SCRIPT_DIR}/10_process_af3_results.py -i \\"$S1_AF3_RESULT_DIR\\" -o \\"$S1_FINAL_PDB_DIR\\"" 3
        run_step "Step 1.4.2: 提取 Stage 1 物理特征 (RMSD, DockQ, AF3_Score)" \\
            "python \${SCRIPT_DIR}/03_analyze_af3_structures.py \\"$S1_FINAL_PDB_DIR\\" --csv \\"$S1_COMBINATIONS_CSV\\" --report \\"$S1_REPORT_TXT\\" --output \\"$S1_FINAL_REPORT_CSV\\" --threads \${THREADS}" 3
    fi

    # ==================== STAGE 2 ====================
    log_header "STAGE 2: 帕累托高阶重组 (MBE 多体推演)"
    conda activate "$ENV_ANTIBODY"

    if ! skip_if_done "\${S2_COMBINATIONS_CSV}" "Step 2.1: 纯物理 MBE 帕累托重组"; then
        mkdir -p "$S2_AF3_INPUT_DIR"
        local MUT_TXT_PATH="../../Mutation/\${PROJECT_PREFIX}_mutation_sites.txt"
        local S2_EXTRA=""
        if [ -f "$MUT_TXT_PATH" ]; then S2_EXTRA="\${S2_EXTRA} --mandatory_txt \\"\${MUT_TXT_PATH}\\""; fi
        if [ "$S2_DISABLE_GLYCO_FILTER" == "1" ]; then S2_EXTRA="\${S2_EXTRA} --disable_glyco_filter"; fi
        if [ -n "$S2_MAX_VH_INSTABILITY" ]; then S2_EXTRA="\${S2_EXTRA} --max_vh_instability \${S2_MAX_VH_INSTABILITY}"; fi
        if [ -n "$S2_MAX_VL_INSTABILITY" ]; then S2_EXTRA="\${S2_EXTRA} --max_vl_instability \${S2_MAX_VL_INSTABILITY}"; fi
        if [ -n "$S2_MIN_VH_PI" ]; then S2_EXTRA="\${S2_EXTRA} --min_vh_pi \${S2_MIN_VH_PI}"; fi
        if [ -n "$S2_MAX_VH_PI" ]; then S2_EXTRA="\${S2_EXTRA} --max_vh_pi \${S2_MAX_VH_PI}"; fi
        if [ -n "$S2_MIN_VL_PI" ]; then S2_EXTRA="\${S2_EXTRA} --min_vl_pi \${S2_MIN_VL_PI}"; fi
        if [ -n "$S2_MAX_VL_PI" ]; then S2_EXTRA="\${S2_EXTRA} --max_vl_pi \${S2_MAX_VL_PI}"; fi

        run_step "Step 2.1: 启动 06 脚本 MBE 物理重组引擎" \\
            "python \${SCRIPT_DIR}/06_pareto_recombination.py \\"$S1_FINAL_REPORT_CSV\\" --out_csv \\"$S2_COMBINATIONS_CSV\\" --out_json_dir \\"$S2_AF3_INPUT_DIR\\" --max_vh \${S2_MAX_VH} --max_vl \${S2_MAX_VL} --min_muts \${S2_MIN_MUTS} --max_muts \${S2_MAX_MUTS} --max_clinical_candidates \${S2_MAX_CLINICAL_CANDIDATES} --sweet_spot_k \${S2_SWEET_SPOT_K} --gaussian_sigma \${S2_GAUSSIAN_SIGMA} --min_af3_score \${S2_MIN_AF3_SCORE} --mc_limit \${S2_MC_LIMIT} --threads \${THREADS}\${S2_EXTRA}" 5
    fi

    if ! skip_if_done "\${S2_AF3_INPUT_DIR}/.done_2_2_msa_hijack" "Step 2.2: 跨阶段目录穿透与特征窃取"; then
        mkdir -p "$S2_AF3_RESULT_DIR" "$S2_FINAL_PDB_DIR"
        cp -ul "\${S1_FINAL_PDB_DIR}"/*.pdb "\${S2_FINAL_PDB_DIR}"/ 2>/dev/null || true
        cp -ul "\${S1_FINAL_PDB_DIR}"/*_summary_confidences.json "\${S2_FINAL_PDB_DIR}"/ 2>/dev/null || true

        for s1_dir in "\${S1_AF3_RESULT_DIR}"/*/; do
            if [ -d "$s1_dir" ]; then
                local base_name=$(basename "$s1_dir")
                if [ -f "\${S2_AF3_INPUT_DIR}/\${base_name}.json" ] && [ ! -d "\${S2_AF3_RESULT_DIR}/\${base_name}" ]; then
                    cp -al "$s1_dir" "\${S2_AF3_RESULT_DIR}/" 2>/dev/null || true
                fi
            fi
        done

        local S1_HUM_JSON=$(ls "\${S1_AF3_INPUT_DIR}"/*_VH_Humanized_Original_VL_Humanized_Original.json 2>/dev/null | head -n 1 || true)
        if [ -n "$S1_HUM_JSON" ]; then
            local HUM_NAME="$(basename "$S1_HUM_JSON" .json)"
            local HUM_DATA_JSON="\${S1_AF3_RESULT_DIR}/\${HUM_NAME}/\${HUM_NAME}_data.json"
            if [ -f "$HUM_DATA_JSON" ]; then
                run_step "Step 2.2.3: 激活 08b 引擎，伪造 S2 高阶变体特征" \\
                    "python \${SCRIPT_DIR}/08b_batch_msa_hijacker.py \\"$S1_HUM_JSON\\" \\"$HUM_DATA_JSON\\" \\"$S2_AF3_INPUT_DIR\\" \\"$S2_AF3_RESULT_DIR\\"" 3
            fi
        fi
        touch "\${S2_AF3_INPUT_DIR}/.done_2_2_msa_hijack"
    fi

    if ! skip_if_done "\${S2_AF3_RESULT_DIR}/.done_2_3_af3" "Step 2.3: AF3 高阶阵列预测"; then
        run_step "Step 2.3: 呼叫 09 调度中枢，投递 S2 阵列至 GPU" \\
            "bash \${SCRIPT_DIR}/09_submit_af3_cluster.sh \\"$S2_AF3_INPUT_DIR\\"" 5
        wait_af3_jobs "$S2_AF3_INPUT_DIR" "Stage 2 AF3"
        touch "\${S2_AF3_RESULT_DIR}/.done_2_3_af3"
    fi

    if ! skip_if_done "$S2_FINAL_REPORT_CSV" "Step 2.4: Stage 2 结构解析终表"; then
        run_step "Step 2.4.1: 解析 AF3 S2 结果" \\
            "python \${SCRIPT_DIR}/10_process_af3_results.py -i \\"$S2_AF3_RESULT_DIR\\" -o \\"$S2_FINAL_PDB_DIR\\"" 3
        run_step "Step 2.4.2: 提取 Stage 2 物理特征" \\
            "python \${SCRIPT_DIR}/03_analyze_af3_structures.py \\"$S2_FINAL_PDB_DIR\\" --csv \\"$S2_COMBINATIONS_CSV\\" --report \\"$S1_REPORT_TXT\\" --output \\"$S2_FINAL_REPORT_CSV\\" --threads \${THREADS}" 3
    fi

    # ==================== STAGE 3 ====================
    log_header "STAGE 3: 终极选拔与 AF3 高精度渲染"
    conda activate "$ENV_ANTIBODY"

    if ! skip_if_done "\${S3_STAGE3_CSV}" "Step 3.1: 精英抽样选拔"; then
        run_step "Step 3.1: 执行 08 脚本提取 Top \${S3_TOP_N} 精英水池" \\
            "python \${SCRIPT_DIR}/08_elite_selector.py \\"$S2_FINAL_REPORT_CSV\\" --top_n \${S3_TOP_N} --sweet_spot_k \${S3_SWEET_SPOT_K} --gaussian_sigma \${S3_GAUSSIAN_SIGMA} --min_af3_score \${S3_MIN_AF3_SCORE} --out_csv \\"$S3_STAGE3_CSV\\" --out_fasta_dir \\"$S3_AF3_FASTA_DIR\\" --out_json_dir \\"$S3_AF3_INPUT_DIR\\"" 3
    fi

    if ! skip_if_done "\${S3_AF3_INPUT_DIR}/.done_3_2_msa_hijack" "Step 3.2: 智能穿透与 MSA 策略"; then
        mkdir -p "$S3_AF3_RESULT_DIR" "$S3_FINAL_PDB_DIR"
        log_info "评估 Stage 3 MSA 策略: \${S3_MSA_STRATEGY}"

        if [ "\${S3_MSA_STRATEGY}" == "shared" ]; then
            cp -ul "\${S2_FINAL_PDB_DIR}"/*.pdb "\${S3_FINAL_PDB_DIR}"/ 2>/dev/null || true
            cp -ul "\${S2_FINAL_PDB_DIR}"/*_summary_confidences.json "\${S3_FINAL_PDB_DIR}"/ 2>/dev/null || true
            for hist_dir in "\${S1_AF3_RESULT_DIR}"/*/ "\${S2_AF3_RESULT_DIR}"/*/; do
                if [ -d "$hist_dir" ]; then
                    local base_name=$(basename "$hist_dir")
                    if [ -f "\${S3_AF3_INPUT_DIR}/\${base_name}.json" ] && [ ! -d "\${S3_AF3_RESULT_DIR}/\${base_name}" ]; then
                        cp -al "$hist_dir" "\${S3_AF3_RESULT_DIR}/" 2>/dev/null || true
                    fi
                fi
            done
        else
            for base_key in "Humanized_Original_VL_Humanized_Original" "Parental_Murine"; do
                local s1_base_dir=$(ls -d "\${S1_AF3_RESULT_DIR}"/*\${base_key}*/ 2>/dev/null | head -n 1 || true)
                if [ -n "$s1_base_dir" ] && [ -d "$s1_base_dir" ]; then
                    local b_name=$(basename "$s1_base_dir")
                    if [ -f "\${S3_AF3_INPUT_DIR}/\${b_name}.json" ] && [ ! -d "\${S3_AF3_RESULT_DIR}/\${b_name}" ]; then
                        cp -al "$s1_base_dir" "\${S3_AF3_RESULT_DIR}/" 2>/dev/null || true
                    fi
                fi
            done
        fi
        touch "\${S3_AF3_INPUT_DIR}/.done_3_2_msa_hijack"
    fi

    if ! skip_if_done "\${S3_AF3_RESULT_DIR}/.done_3_3_af3" "Step 3.3: AF3 终极渲染"; then
        run_step "Step 3.3: 呼叫 09 调度中枢启动 S3 决战" \\
            "bash \${SCRIPT_DIR}/09_submit_af3_cluster.sh \\"$S3_AF3_INPUT_DIR\\"" 5
        wait_af3_jobs "$S3_AF3_INPUT_DIR" "Stage 3 AF3"
        touch "\${S3_AF3_RESULT_DIR}/.done_3_3_af3"
    fi

    if ! skip_if_done "$S3_FINAL_REPORT_CSV" "Step 3.4: 终极物理解析"; then
        run_step "Step 3.4.1: 解析 AF3 S3 产物" \\
            "python \${SCRIPT_DIR}/10_process_af3_results.py -i \\"$S3_AF3_RESULT_DIR\\" -o \\"$S3_FINAL_PDB_DIR\\"" 3
        run_step "Step 3.4.2: 双轨规范化重命名 (09d)" \\
            "python \${SCRIPT_DIR}/11_rename_af3_pdb.py --csv_file \\"$S3_STAGE3_CSV\\" --pdb_dir \\"$S3_FINAL_PDB_DIR\\"" 3
        run_step "Step 3.4.3: 满血物理与置信度特征提取" \\
            "python \${SCRIPT_DIR}/12_analyze_af3_structs.py \\"$S3_FINAL_PDB_DIR\\" --csv \\"$S3_STAGE3_CSV\\" --report \\"$S1_REPORT_TXT\\" --output \\"$S3_FINAL_REPORT_CSV\\" --threads \${THREADS}" 3
    fi

    # ==================== STAGE 4 ====================
    log_header "STAGE 4: 多维免疫原性与成药性评估"

    if ! skip_if_done "$S4_PROGEN_CSV" "Step 4.1: ProGen2 语言模型评估"; then
        conda activate "$ENV_PROGEN"
        run_step "Step 4.1: 提取 ProGen2 天然度打分" \\
            "python \${SCRIPT_DIR}/14_stage4a_progen2.py \\"$S3_AF3_FASTA_DIR\\" --out_csv \\"$S4_PROGEN_CSV\\" --model \\"\${S4_PROGEN_MODEL}\\" --device \\"\${S4_PROGEN_DEVICE}\\"" 5
    fi

    if ! skip_if_done "$S4_ADA_CSV" "Step 4.2: NetMHCIIpan 免疫原性评估"; then
        conda activate "$ENV_ADA"
        run_step "Step 4.2: HLA-II 结合与临床 ADA 风险筛查" \\
            "python \${SCRIPT_DIR}/15_stage4b_netmhciipan.py \\"$S3_AF3_FASTA_DIR\\" --out_csv \\"$S4_ADA_CSV\\" --workers \${S4_ADA_WORKERS}" 5
    fi

    if ! skip_if_done "$S4_BIOPHI_CSV" "Step 4.3: BioPhi OASIS 人源化评级"; then
        conda activate "$ENV_BIOPHI"
        run_step "Step 4.3: OASIS 9-mers 人源化分析" \\
            "cat \\"$S3_AF3_FASTA_DIR\\"/*.fasta > \\"$S3_AF3_MERGED_FASTA\\" && biophi oasis \\"$S3_AF3_MERGED_FASTA\\" --oasis-db \\"$OASIS_DB\\" --output \\"$S4_BIOPHI_XLSX\\" --summary" 5
        conda activate "$ENV_ANTIBODY"
        run_step "Step 4.3.1: BioPhi 表格转 CSV" \\
            "python -c \\"import pandas as pd; df=pd.read_excel('$S4_BIOPHI_XLSX', sheet_name=0); df.to_csv('$S4_BIOPHI_CSV', index=False, encoding='utf-8-sig')\\"" 3
    fi

    # ==================== STAGE 5 ====================
    log_header "STAGE 5: 全景数据缝合与报告交付"
    conda activate "$ENV_ANTIBODY"

    if ! skip_if_done "$ULTIMATE_REPORT_EXCEL" "Step F.1: 全景宽表缝合"; then
        run_step "Step F.1: 多维度数据融合 (16)" \\
            "python \${SCRIPT_DIR}/16_ultimate_report_compiler.py --base \\"$S3_STAGE3_CSV\\" --struct \\"$S3_FINAL_REPORT_CSV\\" --progen \\"$S4_PROGEN_CSV\\" --ada \\"$S4_ADA_CSV\\" --biophi \\"$S4_BIOPHI_CSV\\" -o \\"$ULTIMATE_REPORT_EXCEL\\"" 3
    fi

    if ! skip_if_done "$FINAL_TOP_REPORT" "Step F.2: 湿实验候选发牌"; then
        run_step "Step F.2: 挑选 Top \${S5_TOP_K} 湿实验名单 (17)" \\
            "python \${SCRIPT_DIR}/17_final_candidates_selector.py \\"$DASHBOARD_FILE\\" --out_csv \\"$FINAL_TOP_REPORT\\" --out_fasta \\"$FINAL_TOP_FASTA\\" --top_k \${S5_TOP_K} --sweet_spot_k \${S5_SWEET_SPOT_K} --gaussian_sigma \${S5_GAUSSIAN_SIGMA}" 3
    fi

    if ! skip_if_done "$FINAL_WORD_REPORT" "Step F.3: Word 结案报告渲染"; then
        run_step "Step F.3: 生成 IMGT 溯源 Word 报告 (18)" \\
            "python \${SCRIPT_DIR}/18_generate_word_report.py --csv_file \\"$FINAL_TOP_REPORT\\" --report_txt \\"$S1_REPORT_TXT\\" --imgt_dir \\"$IMGT_DB_DIR\\" --output_docx \\"$FINAL_WORD_REPORT\\"" 3
    fi

    local GLOBAL_END_TS=$(date +%s)
    local TOTAL_SECS=$((GLOBAL_END_TS - GLOBAL_START_TS))
    echo ""
    echo "========================================================================================"
    echo " 项目 [ \${PROJECT_PREFIX} ] 全链路成功贯通！总耗时: $(format_time "$TOTAL_SECS")"
    echo "   1. 决策汇总: \${DASHBOARD_FILE}"
    echo "   2. 合成序列: \${FINAL_TOP_FASTA}"
    echo "   3. Word报告: \${FINAL_WORD_REPORT}"
    echo "   4. 审计日志: \${LOG_FILE}"
    echo "========================================================================================"
}

run_pipeline_main "$@" 2>&1 | awk -v log_file="$LOG_FILE" '{
    print $0 > "/dev/stderr"
    gsub(/\\033\\[[0-9;]*[a-zA-Z]/, "")
    print $0 >> log_file
    fflush(log_file)
}'
`;
}
