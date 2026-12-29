import { EnvironmentIncompatible, EnvironmentNotFound, EnvironmentUnavailable } from "@vibest/schema/environment"
import { DirectoryNotFound, DirectoryUnreadable, FileNotFound, Files } from "@vibest/schema/files"
import { Location, LocationNotFound } from "@vibest/schema/location"
import { Schema } from "effect"
import { HttpApiEndpoint } from "effect/http-api"

import { callerGroup, described } from "../endpoint.ts"
import { Forbidden } from "../errors.ts"
import { InvalidCursor, Page, PageQuery } from "../page.ts"

export const FsGroup = callerGroup(
  "fs",
  "Files of a location (worktree, repository or project folder) and folders of an environment",
  HttpApiEndpoint.get("fs.read", "/api/fs/read", {
    query: Schema.Struct({
      ...Location.Query.fields,
      path: Schema.String.annotate({
        description: "The file's path relative to the location, such as artifacts/plan.md",
      }),
    }),
    success: Files.Content,
    error: [Forbidden, LocationNotFound, FileNotFound],
  }).pipe(
    described("Read a file of a session's worktree, a project's repository or a project folder", "user", {
      description:
        "The file's bytes, unchanged. ETag, Last-Modified, one Range (206, 416) and If-None-Match (304) work as in HTTP; a path outside the location is Forbidden.",
    }),
  ),
  HttpApiEndpoint.get("fs.find", "/api/fs/find", {
    query: Schema.Struct({ ...Files.FindQuery.fields, ...PageQuery }),
    success: Page("FileFindPage", Files.Entry, { location: Location.Info }),
    error: [Forbidden, LocationNotFound, InvalidCursor],
  }).pipe(
    described("Find files and folders in a session's worktree, a project's repository or a project folder", "user", {
      description:
        "Entries whose path contains the query, sorted by path, with size and modifiedAt; page on with cursor.next. Symlinks that leave the location are left out.",
    }),
  ),
  HttpApiEndpoint.get("fs.directory.list", "/api/fs/directory", {
    query: Files.DirectoryQuery,
    success: Page("DirectoryPage", Files.DirectoryEntry, {
      directory: Schema.String,
      userHome: Schema.String,
    }),
    error: [
      Forbidden,
      DirectoryNotFound,
      DirectoryUnreadable,
      EnvironmentNotFound,
      EnvironmentUnavailable,
      EnvironmentIncompatible,
    ],
  }).pipe(
    described("List folders directly inside a directory", "user", {
      description:
        "Every folder in directory (or the user's home folder when omitted), including hidden ones and links to folders, sorted by name; no files. repository marks the top of a Git repository.",
    }),
  ),
)
