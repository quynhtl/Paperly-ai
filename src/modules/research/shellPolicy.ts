// What a research flow is allowed to run, before the user is asked.
//
// Phase 5 gives the session a `Bash` tool so `experiment-runner` can run the
// experiment it used to only describe. That is the largest widening this
// surface has had, so it is worth being exact about what holds it:
//
//  1. **No shell until a plan is approved.** The flow gets no run directory
//     until a `run_experiment` card for an actual plan comes back `allowed` in
//     this same turn. Before that, every command is refused without asking --
//     there is nothing for the user to weigh yet.
//  2. **One card per command.** `Bash` is deliberately left out of
//     `--allowedTools`, so the CLI asks about every call, and Paperly routes
//     the question to the same gate `add_note` uses. The user reads the command
//     as it will run.
//  3. **This file.** A command that is obviously not an experiment never
//     reaches the user at all.
//  4. **The CLI's own confinement.** Measured: with the workspace as the
//     working directory, Claude Code refuses a redirection outside it by
//     itself ("The path is outside the working directories for this session").
//
// Be clear about what (3) is and is not. It is a denylist over the command
// text, so it removes the obvious and nothing more: a shell command is a
// program, and no pattern decides what a program does. A reviewed `python3
// script.py` can still read any file this user can read. **The click is the
// boundary; this file only keeps the obvious off the user's screen.** That is
// also why the checks run over the raw string rather than just its tokens:
// over-refusing costs a sentence in the report, under-refusing costs the user.
//
// No runtime imports: the test loads this file straight into Node.

/** Where a turn's run directory goes, under the project's workspace. */
export const RUNS_FOLDER = "runs";

export type ShellVerdict = "ask" | "refuse";

export interface ShellReview {
  verdict: ShellVerdict;
  /**
   * Why, in a sentence the model can act on and the user can read. For
   * `refuse` it says what to do instead; for `ask` it is empty.
   */
  reason: string;
}

export interface ShellPolicyInput {
  /** The command as the CLI would run it. */
  command: string;
  /** The only directory this turn may work in, absolute. */
  runDirectory: string;
}

/** A command longer than this cannot be read by the person approving it. */
const COMMAND_LIMIT = 4000;

/**
 * Programs refused outright, with what to say instead. The point of naming
 * each one is that the refusal is explainable: a model that is told "no
 * package managers, the user installs dependencies themselves" writes a
 * different plan next time, and one that is told "denied" tries again.
 */
const REFUSED_PROGRAMS: Array<{ names: string[]; reason: string }> = [
  {
    names: ["sudo", "doas", "su"],
    reason: "Paperly never runs anything as another user. Drop the privilege escalation.",
  },
  {
    names: ["curl", "wget", "nc", "ncat", "telnet", "ssh", "scp", "sftp", "rsync", "ftp"],
    reason:
      "This flow has no network from the shell. If the experiment needs data, name it in the plan's " +
      "cost so the user can fetch it themselves, and read it from the run directory.",
  },
  {
    names: ["npm", "npx", "yarn", "pnpm", "pip", "pip2", "pip3", "gem", "cargo", "brew", "conda", "poetry", "uv", "apt", "apt-get", "port"],
    reason:
      "Paperly does not install anything on the user's machine. Run the experiment with what is " +
      "already there, and list any missing dependency as a blocker for the user to install.",
  },
  {
    names: ["git", "hg", "svn"],
    reason:
      "A research flow does not touch a repository. The run directory is a plain folder; keep the " +
      "experiment inside it.",
  },
  {
    names: ["docker", "podman", "kubectl", "colima", "vagrant"],
    reason: "No containers or clusters from a research flow.",
  },
  {
    names: ["launchctl", "crontab", "at", "systemctl", "systemsetup", "networksetup", "defaults", "scutil"],
    reason: "Nothing here changes how the user's machine is set up, or schedules work to run later.",
  },
  {
    names: ["osascript", "open", "automator", "shortcuts"],
    reason: "A research flow does not drive the user's desktop or open applications.",
  },
  {
    names: ["security", "codesign", "spctl", "csrutil", "keychain"],
    reason: "Nothing here reads or changes keychains, signatures or system protection.",
  },
  {
    names: ["shutdown", "reboot", "halt", "diskutil", "dd", "mkfs", "mount", "umount", "fdisk", "newfs"],
    reason: "No command that could lose the user's data runs from a research flow.",
  },
  {
    names: ["killall", "pkill", "kill", "renice"],
    reason:
      "Killing processes from a flow can take Paperly itself down. Use the plan's stopping rule " +
      "instead: finish, and report.",
  },
  {
    names: ["nohup", "disown", "setsid", "screen", "tmux", "caffeinate"],
    reason:
      "A command may not outlive the approval that allowed it. Run it in the foreground so its " +
      "output is part of the result.",
  },
  {
    names: ["sh", "bash", "zsh", "dash", "ksh", "csh", "fish", "env", "xargs", "find", "make", "time", "watch", "nice", "parallel"],
    reason:
      "No nested shell and nothing that re-dispatches another command. `bash -c \"…\"`, `env X=1 cmd`, " +
      "`xargs`, `find -exec` and a Makefile all put the real command somewhere the program check cannot " +
      "see it -- `bash -c \"curl …\"` would otherwise pass as `bash`. Run the program directly.",
  },
  {
    names: ["chown", "chgrp", "chflags", "xattr"],
    reason: "Ownership and file flags are the user's business, not a flow's.",
  },
  {
    names: ["softwareupdate", "mas", "installer", "pkgutil"],
    reason: "Paperly does not install or update software.",
  },
];

/**
 * Text that is refused wherever it appears in the command, including inside a
 * quoted script. Each entry is somewhere the user's own life is kept, or a
 * construct that hides what will run from the person approving it.
 */
const REFUSED_TEXT: Array<{ needles: string[]; reason: string }> = [
  {
    needles: ["$(", "`", "${", "<(", ">(", "eval ", "exec ", "source ", "| sh", "| bash", "| zsh", "|sh", "|bash"],
    reason:
      "The command has to say what it runs. Substitution, `eval` and piping into a shell hide that " +
      "from the person approving it, so Paperly refuses them. Write the command out in full.",
  },
  {
    needles: [".."],
    reason:
      "A path may not climb out of the run directory. Use paths relative to it, with no `..` in them.",
  },
  {
    needles: ["~", "$HOME", "${HOME}"],
    reason: "The home directory is out of bounds. Everything the experiment needs lives in the run directory.",
  },
  {
    needles: [
      "Application Support",
      "/Zotero",
      "zotero.sqlite",
      "paperly-research",
      ".ssh",
      ".aws",
      ".gnupg",
      ".netrc",
      ".npmrc",
      ".config",
      ".git-credentials",
      "Keychains",
      "/etc/",
      "/private/etc",
      "/var/db",
      "/System",
      "id_rsa",
      "id_ed25519",
      "ANTHROPIC_API_KEY",
      ".claude",
      "CLAUDE.md",
    ],
    reason:
      "That path or name is off limits: it is the user's own data, their credentials, the system, or " +
      "Paperly's own configuration. An experiment reads and writes only inside the run directory.",
  },
  {
    needles: ["&"],
    reason:
      "No backgrounding, and no chaining with `&`. One command, in the foreground, so its result is " +
      "what the gate approved.",
  },
];

/**
 * Splits a command into words, respecting single and double quotes, so the
 * program name of each stage can be found. Not a shell parser -- it only has
 * to be right about where a word begins.
 */
export function shellWords(command: string): string[] {
  const words: string[] = [];
  let word = "";
  let quote: '"' | "'" | null = null;
  for (const character of command) {
    if (quote) {
      if (character === quote) {
        quote = null;
      } else {
        word += character;
      }
      continue;
    }
    if (character === '"' || character === "'") {
      quote = character;
      continue;
    }
    if (/\s/.test(character)) {
      if (word) {
        words.push(word);
        word = "";
      }
      continue;
    }
    word += character;
  }
  if (word) {
    words.push(word);
  }
  return words;
}

/**
 * The program names a command runs: the first word, and the first word after
 * every separator. `a && b | c; d` names a, b, c and d.
 */
export function programNames(command: string): string[] {
  const names: string[] = [];
  let expectProgram = true;
  for (const word of shellWords(command)) {
    // `python3;rm x` is two stages written as one word, so a separator inside a
    // word counts as a separator: splitting on it keeps `rm` visible.
    const pieces = word.split(/[;|&]+/);
    for (let index = 0; index < pieces.length; index += 1) {
      if (index > 0) {
        expectProgram = true;
      }
      const piece = pieces[index];
      if (!piece) {
        continue;
      }
      if (!expectProgram) {
        continue;
      }
      // `VAR=1 python3 x.py` runs python3; an assignment is not a program.
      if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(piece)) {
        continue;
      }
      expectProgram = false;
      // /usr/bin/python3 and python3 are the same program for this purpose.
      const base = piece.split("/").pop() ?? piece;
      names.push(base.toLowerCase());
    }
  }
  return names;
}

/**
 * Whether an absolute path in the command is allowed. The run directory is,
 * and so are the read-only places an interpreter lives -- `/usr/bin/python3`
 * is a normal way to name python. Everything else is not.
 */
function absolutePathAllowed(token: string, runDirectory: string): boolean {
  if (token === runDirectory || token.startsWith(`${runDirectory}/`)) {
    return true;
  }
  return ["/usr/bin/", "/usr/local/bin/", "/bin/", "/opt/homebrew/bin/", "/usr/sbin/"].some((prefix) =>
    token.startsWith(prefix),
  );
}

/**
 * Strips one leading `cd <run directory> &&` and answers what is left to
 * review. Exactly one, exactly that directory, and only at the start: anything
 * else keeps its `&&` and is refused by the scan below.
 */
export function withoutRunDirectoryPrefix(command: string, runDirectory: string): string {
  if (!runDirectory) {
    return command;
  }
  for (const written of [runDirectory, `"${runDirectory}"`, `'${runDirectory}'`]) {
    const prefix = `cd ${written} && `;
    if (command.startsWith(prefix)) {
      return command.slice(prefix.length).trim();
    }
  }
  return command;
}

/**
 * Paperly's own answer, before the user is asked: `ask` to put the command on a
 * card, `refuse` to stop it here with a reason the model can act on.
 */
export function reviewShellCommand(input: ShellPolicyInput): ShellReview {
  const command = input.command ?? "";
  const trimmed = command.trim();
  if (!trimmed) {
    return { verdict: "refuse", reason: "There is no command to run." };
  }
  if (trimmed.length > COMMAND_LIMIT) {
    return {
      verdict: "refuse",
      reason:
        `A command of ${trimmed.length} characters cannot be read by the person approving it. ` +
        "Put the code in a file inside the run directory and run that file.",
    };
  }
  if (/[\r\n]/.test(trimmed)) {
    return {
      verdict: "refuse",
      reason:
        "One line per command: a multi-line script hides its later lines from the card. Write the " +
        "script into a file in the run directory, then run it.",
    };
  }
  if (!input.runDirectory || !input.runDirectory.startsWith("/")) {
    return { verdict: "refuse", reason: "This flow has no run directory, so it cannot run anything." };
  }

  // The CLI's working directory is the *workspace*, not the run directory, so
  // a command has to get into the run directory before it does anything --
  // otherwise a relative `train.py` lands next to the Coordinator's own
  // instructions. `cd <run directory> &&` is therefore allowed as a prefix, and
  // only as a prefix: it is stripped here, and what follows is reviewed as the
  // one command it has to be, `&&` and all. Measured: without this the runner
  // dropped the `cd` rather than the chaining, which is the wrong half.
  const body = withoutRunDirectoryPrefix(trimmed, input.runDirectory);

  // The run directory sits inside `paperly-research`, which is itself on the
  // off-limits list -- naming it in full would otherwise refuse the one path
  // the command is supposed to use. So it is taken out before the scan, and
  // every *other* mention of the profile still trips.
  const scanned = body.split(input.runDirectory).join("<run>");
  for (const group of REFUSED_TEXT) {
    for (const needle of group.needles) {
      if (scanned.includes(needle)) {
        return { verdict: "refuse", reason: `Paperly will not run this: ${group.reason} (found \`${needle}\`)` };
      }
    }
  }

  const names = programNames(body);
  for (const group of REFUSED_PROGRAMS) {
    const hit = names.find((name) => group.names.includes(name));
    if (hit) {
      return { verdict: "refuse", reason: `Paperly will not run \`${hit}\`: ${group.reason}` };
    }
  }

  for (const raw of shellWords(body)) {
    // `python3 a.py >/Users/someone/x` is one word beginning with `>`, so the
    // path would slip past a check that only looks at words starting with `/`.
    // The CLI refuses a redirection outside its working directories too, but
    // this file should not depend on that.
    const word = raw.replace(/^(?:\d*&?>>?|<<?|&>)/, "");
    if (word.startsWith("/") && !absolutePathAllowed(word, input.runDirectory)) {
      return {
        verdict: "refuse",
        reason:
          `\`${word}\` is outside the run directory (${input.runDirectory}). An experiment reads and ` +
          "writes only there; name files relative to it.",
      };
    }
  }

  return { verdict: "ask", reason: "" };
}

/**
 * The name a file written into the run directory may have.
 *
 * This exists because of what the shell deliberately cannot do. The runner has
 * no file tools, and a command is one line, so there is no way to write a
 * script: a heredoc is multi-line and `python3 -c "…"` past a few thousand
 * characters is unreadable on a card. Measured -- the runner reached for
 * `cat > quote_verify.py <<'EOF'` and was refused, with nowhere to go.
 *
 * So Paperly writes the file and the shell only runs it. Nothing is gated here:
 * a file in an empty throwaway directory does nothing until a command runs it,
 * and *that* command is a card. The same split as the research state, which is
 * free to write because nothing in it reaches the user.
 *
 * Unlike `safeOutputName` this invents no extension: a script's extension is
 * what decides how it runs, and guessing `.md` for `train.py` would be worse
 * than refusing.
 */
export function safeRunFileName(name: string): string | null {
  const base = (name || "").split(/[\\/]/).pop() ?? "";
  const kept = base
    .normalize("NFKD")
    .replace(/[^A-Za-z0-9._-]/g, "")
    .replace(/^[.\-]+/, "")
    .trim()
    .slice(0, 80);
  if (!kept || kept.includes("..") || !/^[A-Za-z0-9][A-Za-z0-9._-]*\.[A-Za-z0-9]{1,8}$/.test(kept)) {
    return null;
  }
  return kept;
}

/**
 * The folder name a turn's run directory gets. The turn id is Paperly's own
 * hex, but it becomes a path, so it is filtered like one.
 */
export function runFolderName(turnId: string): string | null {
  const name = (turnId || "").trim().toLowerCase();
  return /^[a-z0-9][a-z0-9_-]{0,63}$/.test(name) ? name : null;
}
