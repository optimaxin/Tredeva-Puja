import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = resolve(import.meta.dirname, "../..");

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    const isCode = /\.(ts|tsx)$/.test(name);
    const isTest = /\.test\.(ts|tsx)$/.test(name);
    // " 2" files are macOS iCloud duplicates of real files.
    return isCode && !isTest && !/ 2\./.test(name) ? [path] : [];
  });
}

describe("email + password is login only", () => {
  const files = sourceFiles(SRC);
  const forbidden = ["create" + "UserWithEmailAndPassword", "create" + "UserWithEmail"];

  it("never creates an account from the browser", () => {
    expect(files.length).toBeGreaterThan(50);
    const offenders = files.filter((f) => {
      const text = readFileSync(f, "utf8");
      return forbidden.some((needle) => text.includes(needle));
    });
    expect(offenders).toEqual([]);
  });

  it("only the Firebase wrapper signs in with a password, and only the pandit and temple portal pages use it", () => {
    const users = files
      .filter((f) => readFileSync(f, "utf8").includes("signInWithEmailPassword"))
      .map((f) => f.slice(SRC.length + 1));
    expect(users.sort()).toEqual(
      [
        "components/auth/pandit-sign-in-view.tsx",
        "components/auth/temple-sign-in-view.tsx",
        "lib/firebase/sign-in.ts",
      ].sort(),
    );
  });
});
