/**
 * The supervisor's data model.
 *
 * The shapes are deliberately smaller than the dashboard's: a supervisor needs
 * a run, its task, the phase history for that deliverable, and the log. Keeping
 * them source-agnostic lets the same core serve the live orchestration and the
 * offline CLI without either owning the other's types.
 */

import type { Effect } from "effect";
import type { SupervisionError } from "./errors.js";
import type { SupervisionVerdict } from "./verdict.js";

/** A structured agent-stream event, as the dashboard keeps it. */
export interface SupervisionEvent {
  readonly type: string;
  readonly message?: string;
  readonly name?: string;
  readonly formattedArgs?: string;
  readonly line?: string;
  readonly iteration?: number;
}

/** One phase run of a deliverable. */
export interface SupervisionRun {
  readonly id: string;
  readonly label: string;
  readonly phase: string | undefined;
  readonly status: string;
  readonly attempt: number;
  readonly error: string | undefined;
  readonly workspace: string | undefined;
  readonly startedAt: string | undefined;
  readonly events: readonly SupervisionEvent[];
}

/** The deliverable being supervised. */
export interface SupervisionTask {
  readonly key: string;
  readonly title: string;
  readonly body: string;
  readonly branch: string;
  readonly acceptance: readonly string[];
  readonly dependsOn: readonly string[];
  readonly blocked: boolean;
  readonly outcome: {
    readonly status: string;
    readonly review: string | undefined;
    readonly detail: string | undefined;
  };
}

/** Which orchestration the deliverable belongs to. */
export interface SupervisionOrchestration {
  readonly id: string | undefined;
  readonly name: string | undefined;
  readonly issueRef: string | undefined;
  readonly outcome: string | undefined;
}

/** A log, reduced to the parts a reader needs. */
export interface LogEvidence {
  readonly path: string;
  readonly exists: boolean;
  readonly sourceRunId: string | undefined;
  readonly sourcePhase: string | undefined;
  readonly totalLines: number;
  readonly tail: readonly string[];
  readonly errorWindows: readonly string[];
  readonly events: readonly string[];
}

/** A case already on disk, so a known failure is recognised, not re-investigated. */
export interface PriorIncident {
  readonly fingerprint: string;
  readonly title: string;
  readonly class: string | undefined;
  readonly occurrences: string | undefined;
  readonly resolution: string | undefined;
}

/** Everything the supervisor is shown, and nothing else. */
export interface Evidence {
  readonly root: string;
  readonly orchestration: SupervisionOrchestration;
  readonly run: {
    readonly id: string;
    readonly label: string;
    readonly phase: string | undefined;
    readonly status: string;
    readonly attempt: number;
    readonly error: string | undefined;
    readonly workspace: string | undefined;
  };
  readonly task:
    | {
        readonly key: string;
        readonly title: string;
        readonly body: string;
        readonly branch: string;
        readonly acceptance: readonly string[];
        readonly dependsOn: readonly string[];
        readonly blocked: boolean;
        readonly outcome: SupervisionTask["outcome"];
      }
    | undefined;
  readonly siblings: readonly {
    readonly phase: string | undefined;
    readonly status: string;
    readonly error: string | undefined;
    readonly feedback: string | undefined;
  }[];
  readonly log: LogEvidence;
  readonly priorIncidents: readonly PriorIncident[];
  readonly rules: readonly string[];
}

/** One supervision pass's input. */
export interface SupervisionInput {
  /** Repository root holding `.sandcastle/`. */
  readonly root: string;
  readonly orchestration: SupervisionOrchestration;
  readonly run: SupervisionRun;
  readonly task: SupervisionTask | undefined;
  /** The deliverable's other phase runs, in state order. */
  readonly siblings: readonly SupervisionRun[];
  readonly now: Date;
  /** Ask a model, given the prompt. The caller decides where it runs. */
  readonly runModel: (
    prompt: string,
  ) => Effect.Effect<string, SupervisionError>;
}

/** What a supervision pass produced. */
export interface SupervisionOutcome {
  readonly verdict: SupervisionVerdict;
  readonly evidence: Evidence;
  readonly fingerprint: string;
  readonly occurrences: number;
  readonly incidentPath: string;
  readonly resumePath: string | undefined;
}
