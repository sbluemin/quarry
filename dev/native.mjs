import { execFileSync } from "node:child_process";
import { homedir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { run } from "@tauri-apps/cli";

const [task, ...args] = process.argv.slice(2);
const cargoHome = process.env.CARGO_HOME || join(homedir(), ".cargo");
process.env.PATH = [join(cargoHome, "bin"), process.env.PATH].join(delimiter);

// Tauri can change the current directory to src-tauri during the build.
const target = resolve("src-tauri", "target", "release");
const app = join(target, "bundle", "macos", "Quarry.app");
const exec = (file, ...params) =>
  execFileSync(file, params, { stdio: "inherit" });

switch (task) {
  case "package":
    // Tauri loads bundle.targets from the platform-specific configuration.
    await run(["build", ...args, "--", "--locked"]);
    if (process.platform === "darwin") {
      exec("codesign", "--force", "--sign", "-", app);
      exec("codesign", "--verify", "--strict", app);
    }
    break;
  case "demo":
    exec(
      process.platform === "win32"
        ? join(target, "dbtool.exe")
        : join(app, "Contents", "MacOS", "dbtool"),
      "--demo",
    );
    break;
  case "tauri":
    await run(args, "npm run tauri");
    break;
  case "cargo":
    exec("cargo", ...args);
    break;
  default:
    throw new Error(`Unknown native task: ${task}`);
}
