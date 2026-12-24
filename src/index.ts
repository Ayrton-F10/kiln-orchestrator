// The public entry point of `@f10-io/kiln-orchestrator`: orchestration, jobs, dashboard,
// supervision and the Kiln CLI. The reusable run, agent and sandbox execution
// engine lives in `@ai-hero/sandcastle` and is consumed through the adapters in
// `src/kiln/adapters/`.

export {
  cascadeRoles,
  expandPlan,
  parsePlan,
  planOrchestrationWaves,
  resolveOrchestrateConfig,
} from "./OrchestrateService.js";
export type {
  CascadeCapabilities,
  CascadeConfig,
  CascadeLimits,
  CascadeRole,
  CascadeRoleConfig,
  OrchestrateConfig,
  OrchestrateFileConfig,
  OrchestrateFlags,
  OrchestrateTask,
  PlanNode,
  ReviewAgent,
} from "./OrchestrateService.js";
export {
  formatReviewFeedback,
  hasSecurityConcerns,
  prAgentBinary,
  prAgentDoctor,
  prAgentReviewPaths,
  reviewPolicy,
} from "./orchestrate/pr-agent.js";
export type {
  PrAgentCoverage,
  PrAgentDoctorResult,
  PrAgentFinding,
  PrAgentReport,
  PrAgentReviewPaths,
  PrAgentReviewRequest,
  PrAgentReviewResult,
  ReviewPolicy,
  ReviewPolicyConfig,
} from "./orchestrate/pr-agent.js";
export { startDashboard } from "./startDashboard.js";
export type {
  SandcastleDashboard,
  DashboardEvent,
  DashboardRun,
  Issue,
  ListedIssue,
  OrchestrationPlan,
  RunMeta,
} from "./dashboard/types.js";
export { canonicalIssueRef } from "./issueRef.js";
export {
  createIssueTracker,
  createGitHubIssueTracker,
  createMockIssueTracker,
  withCache,
} from "./dashboard/issue-tracker.js";
export type {
  CreatedIssue,
  IssueDraft,
  IssueTracker,
} from "./dashboard/issue-tracker.js";
export {
  clearServerDiscovery,
  probeServerHealth,
  readServerDiscovery,
  serverDiscoveryPath,
  writeServerDiscovery,
} from "./kiln/server/discovery.js";
export type {
  HealthProbe,
  ServerDiscovery,
  ServerEntry,
  ServerHealth,
} from "./kiln/server/discovery.js";
