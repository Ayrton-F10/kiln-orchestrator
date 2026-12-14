import {
  ConfigDirError as ConfigDirErrorImpl,
  CopyError as CopyErrorImpl,
  DockerError as DockerErrorImpl,
  ExecError as ExecErrorImpl,
  ImageNotFoundError as ImageNotFoundErrorImpl,
  InitError as InitErrorImpl,
  PodmanError as PodmanErrorImpl,
  SyncError as SyncErrorImpl,
  WorktreeError as WorktreeErrorImpl,
} from "../../errors.js";
import { JjError as JjErrorImpl } from "../jj/jjWorkspaceTypes.js";

/** Public-facing error shapes. Effect stays out of the published types. */
export interface ExecError extends Error {
  readonly _tag: "ExecError";
  readonly message: string;
  readonly command: string;
  readonly exitCode?: number;
}

interface ExecErrorConstructor {
  new (args: {
    readonly message: string;
    readonly command: string;
    readonly exitCode?: number;
  }): ExecError;
  readonly prototype: ExecError;
}

export const ExecError: ExecErrorConstructor = ExecErrorImpl;

export interface CopyError extends Error {
  readonly _tag: "CopyError";
  readonly message: string;
}

interface CopyErrorConstructor {
  new (args: { readonly message: string }): CopyError;
  readonly prototype: CopyError;
}

export const CopyError: CopyErrorConstructor = CopyErrorImpl;

export interface DockerError extends Error {
  readonly _tag: "DockerError";
  readonly message: string;
}

interface DockerErrorConstructor {
  new (args: { readonly message: string }): DockerError;
  readonly prototype: DockerError;
}

export const DockerError: DockerErrorConstructor = DockerErrorImpl;

export interface PodmanError extends Error {
  readonly _tag: "PodmanError";
  readonly message: string;
}

interface PodmanErrorConstructor {
  new (args: { readonly message: string }): PodmanError;
  readonly prototype: PodmanError;
}

export const PodmanError: PodmanErrorConstructor = PodmanErrorImpl;

export interface ImageNotFoundError extends Error {
  readonly _tag: "ImageNotFoundError";
  readonly message: string;
}

interface ImageNotFoundErrorConstructor {
  new (args: { readonly message: string }): ImageNotFoundError;
  readonly prototype: ImageNotFoundError;
}

export const ImageNotFoundError: ImageNotFoundErrorConstructor =
  ImageNotFoundErrorImpl;

export interface InitError extends Error {
  readonly _tag: "InitError";
  readonly message: string;
}

interface InitErrorConstructor {
  new (args: { readonly message: string }): InitError;
  readonly prototype: InitError;
}

export const InitError: InitErrorConstructor = InitErrorImpl;

export interface ConfigDirError extends Error {
  readonly _tag: "ConfigDirError";
  readonly message: string;
}

interface ConfigDirErrorConstructor {
  new (args: { readonly message: string }): ConfigDirError;
  readonly prototype: ConfigDirError;
}

export const ConfigDirError: ConfigDirErrorConstructor = ConfigDirErrorImpl;

export interface HostGitError extends Error {
  readonly _tag: "HostGitError";
  readonly message: string;
  readonly args: readonly string[];
  readonly stdout: string;
  readonly stderr: string;
}

export interface WorktreeError extends Error {
  readonly _tag: "WorktreeError";
  readonly message: string;
}

interface WorktreeErrorConstructor {
  new (args: { readonly message: string }): WorktreeError;
  readonly prototype: WorktreeError;
}

export const WorktreeError: WorktreeErrorConstructor = WorktreeErrorImpl;

export interface SyncError extends Error {
  readonly _tag: "SyncError";
  readonly message: string;
}

interface SyncErrorConstructor {
  new (args: { readonly message: string }): SyncError;
  readonly prototype: SyncError;
}

export const SyncError: SyncErrorConstructor = SyncErrorImpl;

/** Failure from a host jj command or workspace operation. */
export interface JjError extends Error {
  readonly _tag: "JjError";
  readonly message: string;
  readonly args: readonly string[];
}

interface JjErrorConstructor {
  new (args: {
    readonly message: string;
    readonly args: readonly string[];
  }): JjError;
  readonly prototype: JjError;
}

export const JjError: JjErrorConstructor = JjErrorImpl;
