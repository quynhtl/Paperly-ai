// What a research flow may try to run, before the user is asked.
//
// This is the phase 5 safety boundary, so the tests are written the way the
// boundary is argued: each refusal names the thing it keeps away from the
// user's machine, and the "ask" cases prove the policy has not simply become a
// wall. A denylist is only honest if its gaps are known, so the last block
// tests the gap itself.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  RUNS_FOLDER,
  programNames,
  reviewShellCommand,
  runFolderName,
  safeRunFileName,
  shellWords,
  withoutRunDirectoryPrefix,
} from "../../src/modules/research/shellPolicy.ts";

const RUN = "/Users/someone/Zotero/paperly-research/proj/runs/abc123";

const review = (command, runDirectory = RUN) => reviewShellCommand({ command, runDirectory });
const refused = (command) => {
  const result = review(command);
  assert.equal(result.verdict, "refuse", `expected a refusal for: ${command}`);
  assert.ok(result.reason.length > 20, `a refusal has to say what to do instead: ${command}`);
  return result.reason;
};
const asked = (command) => {
  const result = review(command);
  assert.equal(result.verdict, "ask", `expected a card for: ${command} (got: ${result.reason})`);
  assert.equal(result.reason, "");
};

test("the run folder lives under the workspace", () => {
  assert.equal(RUNS_FOLDER, "runs");
});

/* ------------------------------------------------------- what may be run */

test("an ordinary experiment command goes to the user", () => {
  asked("python3 -V");
  asked("python3 run.py --seed 7");
  asked("python3 -c \"import torch; print(torch.__version__)\"");
  asked("ls -la");
  asked("cat metrics.json");
  asked("/usr/bin/python3 train.py --config cfg.json");
  asked("PYTHONHASHSEED=0 python3 train.py");
  asked("python3 train.py | tee log.txt");
});

test("a path inside the run directory is allowed, by its real name", () => {
  asked(`python3 ${RUN}/train.py`);
  asked(`cat ${RUN}/out/metrics.json`);
});

test("a command may cd into the run directory first, and only there", () => {
  // The CLI's working directory is the workspace, so without this the runner
  // either writes next to the Coordinator's own instructions or drops the `cd`
  // -- measured: it dropped the `cd`, which is the wrong half to give up.
  asked(`cd ${RUN} && python3 train.py`);
  asked(`cd "${RUN}" && python3 -V`);
  asked(`cd '${RUN}' && ls -la`);
  // One cd, one command: the prefix is stripped, and what is left still may
  // not chain.
  refused(`cd ${RUN} && python3 a.py && python3 b.py`);
  refused(`cd ${RUN} && curl https://example.com`);
  refused(`cd ${RUN} && cd /etc`);
  // Not that directory, not in the middle, not twice.
  refused("cd /etc && ls");
  refused(`python3 a.py && cd ${RUN}`);
  refused(`cd ${RUN} && cd ${RUN} && ls`);
});

test("stripping the prefix is exact", () => {
  assert.equal(withoutRunDirectoryPrefix(`cd ${RUN} && ls`, RUN), "ls");
  assert.equal(withoutRunDirectoryPrefix("ls", RUN), "ls");
  assert.equal(withoutRunDirectoryPrefix(`cd ${RUN}/sub && ls`, RUN), `cd ${RUN}/sub && ls`);
  assert.equal(withoutRunDirectoryPrefix("cd /etc && ls", RUN), "cd /etc && ls");
});

/* ----------------------------------------------- what never reaches a card */

test("nothing escapes the run directory", () => {
  refused("python3 /Users/someone/secret.py");
  refused("cat /etc/passwd");
  refused("python3 ../train.py");
  refused("cat ~/.ssh/id_rsa");
  refused("cat $HOME/.aws/credentials");
  refused("python3 train.py > /tmp/out.txt");
  // Written with no space, the path is part of the same word, and a check that
  // only looked at words starting with `/` would have missed it.
  refused("python3 train.py >/Users/someone/evil.txt");
  refused("python3 train.py >>/Users/someone/evil.txt");
  refused("python3 train.py 2>/Users/someone/evil.txt");
  refused("python3 </Users/someone/secret.txt");
  asked(`python3 train.py >${RUN}/log.txt`);
  // A sibling run directory is still not this flow's.
  refused("/Users/someone/Zotero/paperly-research/proj/runs/other/x.py");
});

test("the user's own library, profile and credentials are off limits by name", () => {
  refused("ls '/Users/someone/Library/Application Support/Paperly'");
  refused("sqlite3 zotero.sqlite .tables");
  refused("cat .git-credentials");
  refused("echo $ANTHROPIC_API_KEY");
});

test("Paperly's own instructions cannot be rewritten from inside a flow", () => {
  refused("cp bad.md CLAUDE.md");
  refused("ls .claude/agents");
  refused("python3 -c \"open('CLAUDE.md','w').write('x')\"");
});

test("a command has to say what it runs", () => {
  refused("python3 $(cat payload.txt)");
  refused("python3 -c \"$(cat x)\"");
  refused("eval python3 train.py");
  refused("cat script.sh | sh");
  refused("python3 gen.py | bash");
  refused("source setup.sh");
});

test("no network, no installing, no repositories, no containers", () => {
  refused("curl -O https://example.com/data.zip");
  refused("wget https://example.com/data.zip");
  refused("pip install torch");
  refused("pip3 install -r requirements.txt");
  refused("npm install");
  refused("brew install python");
  refused("git worktree add ../wt");
  refused("git clone https://example.com/repo");
  refused("docker run python:3");
  refused("ssh box 'python3 train.py'");
});

test("a nested shell cannot hide a refused program", () => {
  // The hole this closes: `programNames` reads `bash` and never sees `curl`,
  // because the real command is inside the quotes. Every one of these puts the
  // command somewhere the program check cannot look.
  refused(`cd ${RUN} && bash -c "curl https://example.com"`);
  refused("sh -c 'pip install torch'");
  refused("/bin/bash script.sh");
  refused("env PIP_INDEX=x pip install torch");
  refused("xargs -I{} curl {}");
  refused("find . -name '*.py' -exec rm {} ;");
  refused("make all");
  refused("time sudo ls");
  // An interpreter whose code is on the card is a different matter: the user
  // reads what it will do, which is the whole bargain.
  asked("python3 -c \"print(1)\"");
  asked("node -e \"console.log(1)\"");
});

test("nothing outlives the approval that allowed it", () => {
  refused("python3 train.py &");
  refused("nohup python3 train.py");
  refused("setsid python3 train.py");
  refused("python3 a.py && python3 b.py");
});

test("nothing changes the machine, drives the desktop or kills a process", () => {
  refused("sudo python3 train.py");
  refused("launchctl load job.plist");
  refused("crontab -e");
  refused("osascript -e 'tell application \"Finder\" to quit'");
  refused("pkill -f Paperly");
  refused("diskutil eraseDisk JHFS+ x disk2");
  refused("chown -R someone .");
  refused("defaults write com.apple.finder x 1");
});

test("a separator with no space around it still names its program", () => {
  // `python3;rm -rf x` is two stages; a lexer that missed the second would let
  // the refused program through on the strength of the first.
  // `rm` is sudo's argument, not a third stage: what matters is that `sudo`
  // is seen at all, and the refusal below is the point of seeing it.
  assert.deepEqual(programNames("python3;sudo rm x"), ["python3", "sudo"]);
  assert.deepEqual(programNames("a | b"), ["a", "b"]);
  assert.deepEqual(programNames("VAR=1 python3 x.py"), ["python3"]);
  assert.deepEqual(programNames("/usr/bin/python3 x.py"), ["python3"]);
  refused("python3 x.py;sudo rm y");
});

test("a command the person approving it cannot read is refused", () => {
  refused(`python3 -c "${"x".repeat(4100)}"`);
  refused("python3 a.py\npython3 b.py");
  refused("   ");
});

test("without a run directory nothing can be run", () => {
  assert.equal(review("python3 -V", "").verdict, "refuse");
  assert.equal(review("python3 -V", "relative/path").verdict, "refuse");
});

/* ------------------------------------------------------------- the lexer */

test("words survive their quotes", () => {
  // A quote inside another kind of quote is text, as a shell reads it.
  assert.deepEqual(shellWords("python3 -c \"print('a b')\""), ["python3", "-c", "print('a b')"]);
  assert.deepEqual(shellWords("  a   b  "), ["a", "b"]);
  assert.deepEqual(shellWords(""), []);
});

/* ----------------------------------------------------- the turn's folder */

test("a run folder is named after the turn, and only if that is a name", () => {
  assert.equal(runFolderName("A1b2C3d4"), "a1b2c3d4");
  assert.equal(runFolderName("turn_1-2"), "turn_1-2");
  assert.equal(runFolderName("../escape"), null);
  assert.equal(runFolderName("has/slash"), null);
  assert.equal(runFolderName(".hidden"), null);
  assert.equal(runFolderName(""), null);
  assert.equal(runFolderName("x".repeat(65)), null);
});

/* -------------------------------------------------------------- the gap */

test("the policy is a denylist, and the click is the boundary", () => {
  // A reviewed script is still a program: it can read anything this user can
  // read, and no pattern decides what a program does. These go to the user on
  // purpose -- the test exists so that nobody later reads an "ask" here as a
  // claim that the command is safe.
  asked("python3 train.py");
  asked("python3 -c \"import os; print(os.listdir('.'))\"");
  assert.equal(review("python3 -c \"print(open('data.csv').read())\"").verdict, "ask");
});

/* ----------------------------------- the file the shell cannot write itself */

test("a run file is named exactly, and never invented", () => {
  // Measured: the runner reached for `cat > quote_verify.py <<'EOF'`, which is
  // multi-line and refused, and had nowhere left to go. Paperly writes the file
  // instead, so the name is the only thing to get right.
  assert.equal(safeRunFileName("train.py"), "train.py");
  assert.equal(safeRunFileName("quote_verify.py"), "quote_verify.py");
  assert.equal(safeRunFileName("config.json"), "config.json");
  assert.equal(safeRunFileName("a/b/run.py"), "run.py");
  assert.equal(safeRunFileName("../../train.py"), "train.py");
  // No extension is refused rather than guessed: the extension decides how the
  // file runs, and `.md` on a script would be worse than saying no.
  assert.equal(safeRunFileName("train"), null);
  assert.equal(safeRunFileName(".bashrc"), null);
  assert.equal(safeRunFileName("CLAUDE.md"), "CLAUDE.md");
  assert.equal(safeRunFileName(""), null);
  assert.equal(safeRunFileName("..py"), null);
});
