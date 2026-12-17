import { randomUUID } from "node:crypto";

import { createOpenLabsClient } from "./_openlabs.js";

const ROOT = "/tmp/openlabs-workspace";
const b64 = (value: string) => Buffer.from(value).toString("base64");
const fail = () => new Error("Sandbox operation unavailable");
export class CodeToolError extends Error {
  public reason?: string;
  constructor(
    public code:
      | "EXEC_HTTP"
      | "EXEC_SCRIPT_FAILED"
      | "EXEC_INVALID_RESULT"
      | "EXEC_TIMEOUT"
      | "EXEC_NETWORK",
    public httpStatus?: number,
  ) {
    super(code);
  }
}
export const codeTools = [
  {
    name: "editor_setup",
    description: "Prepare the shared VS Code tmux terminal",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: "code_write",
    description: "Write UTF-8 content inside the sandbox workspace",
    inputSchema: {
      type: "object",
      properties: { path: { type: "string" }, content: { type: "string" } },
      required: ["path", "content"],
      additionalProperties: false,
    },
  },
  {
    name: "code_open",
    description: "Open a workspace file in VS Code",
    inputSchema: {
      type: "object",
      properties: { path: { type: "string" } },
      required: ["path"],
      additionalProperties: false,
    },
  },
  {
    name: "code_run",
    description: "Run a command visibly in tmux; poll with runId",
    inputSchema: {
      type: "object",
      properties: { command: { type: "string" }, runId: { type: "string" } },
      additionalProperties: false,
    },
  },
  {
    name: "machine_status",
    description: "Read cgroup CPU utilization",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
];

const exec = async (python: string, timeout = 45): Promise<any> => {
  // Never send traceback text, paths, source, or command output to the model.
  const guarded = `import json\ntry:\n${python
    .split("\n")
    .map((line) => ` ${line}`)
    .join(
      "\n",
    )}\nexcept Exception as e:\n reason={'editor unavailable':'EDITOR_IPC_UNAVAILABLE','no CPU quota':'CPU_QUOTA_UNAVAILABLE','metrics':'CPU_METRICS_INVALID','path':'INVALID_PATH','symlink':'UNSAFE_SYMLINK','workspace':'INVALID_WORKSPACE','run active':'RUN_ACTIVE','run missing':'RUN_MISSING'}.get(str(e)) if type(e).__name__=='RuntimeError' else None\n if not reason: reason={'FileNotFoundError':'RESOURCE_UNAVAILABLE','PermissionError':'PERMISSION_DENIED','CalledProcessError':'COMMAND_FAILED'}.get(type(e).__name__,'SCRIPT_FAILED')\n print(json.dumps({'__openlabsFailure':reason}))\n`;
  const token = process.env.OPENLABS_TOKEN;
  if (!token) {
    throw fail();
  }
  let response;
  try {
    response = await fetch(
      "https://openlabs.live/api/builder-sandbox/v1/sandbox/exec",
      {
        method: "POST",
        signal: AbortSignal.timeout((timeout + 5) * 1000),
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          command: `printf '%s' '${b64(
            guarded,
          )}' | base64 -d | /usr/bin/python3`,
          timeout,
        }),
      },
    );
    if (!response.ok) {
      throw new CodeToolError("EXEC_HTTP", response.status);
    }
    let result;
    try {
      result = await response.json();
    } catch {
      throw new CodeToolError("EXEC_INVALID_RESULT");
    }
    if (
      !result ||
      typeof result !== "object" ||
      !Number.isInteger(result.exitCode)
    ) {
      throw new CodeToolError("EXEC_INVALID_RESULT");
    }
    if (result.exitCode !== 0) {
      throw new CodeToolError("EXEC_SCRIPT_FAILED");
    }
    const output =
      typeof result.result === "string" ? result.result : result.stdout;
    if (typeof output !== "string") {
      throw new CodeToolError("EXEC_INVALID_RESULT");
    }
    try {
      const value = JSON.parse(output);
      if (value && typeof value === "object" && "__openlabsFailure" in value) {
        const error = new CodeToolError("EXEC_SCRIPT_FAILED");
        const allowed = [
          "EDITOR_IPC_UNAVAILABLE",
          "CPU_QUOTA_UNAVAILABLE",
          "CPU_METRICS_INVALID",
          "INVALID_PATH",
          "UNSAFE_SYMLINK",
          "INVALID_WORKSPACE",
          "RUN_ACTIVE",
          "RUN_MISSING",
          "RESOURCE_UNAVAILABLE",
          "PERMISSION_DENIED",
          "COMMAND_FAILED",
          "SCRIPT_FAILED",
        ];
        error.reason = allowed.includes(value.__openlabsFailure)
          ? value.__openlabsFailure
          : "SCRIPT_FAILED";
        throw error;
      }
      return value;
    } catch (error) {
      if (error instanceof CodeToolError) {
        throw error;
      }
      throw new CodeToolError("EXEC_INVALID_RESULT");
    }
  } catch (error) {
    if (error instanceof CodeToolError) {
      throw error;
    }
    throw new CodeToolError(
      error instanceof Error &&
      (error.name === "TimeoutError" || error.name === "AbortError")
        ? "EXEC_TIMEOUT"
        : "EXEC_NETWORK",
    );
  }
};

// The remote boundary rechecks every component, including existing parent symlinks.
const prelude = `import os,json,base64,pathlib,subprocess,time
root=pathlib.Path('${ROOT}')
root.mkdir(parents=True,exist_ok=True)
if root.is_symlink() or root.resolve()!=root: raise RuntimeError('workspace')
def safe(relative):
 p=root/relative
 if pathlib.Path(relative).is_absolute() or '..' in pathlib.Path(relative).parts: raise RuntimeError('path')
 for component in [p,*p.parents]:
  if component==root: break
  if component.is_symlink(): raise RuntimeError('symlink')
 if not p.resolve().is_relative_to(root): raise RuntimeError('path')
 return p
`;
const cpu = `
def sample():
 mount=pathlib.Path('/sys/fs/cgroup')
 cg=mount
 # Resolve the current process cgroup rather than measuring host load.
 for line in pathlib.Path('/proc/self/cgroup').read_text().splitlines():
  if line.startswith('0::'):
   sub=line.split('::',1)[1].lstrip('/')
   cg=(mount/sub).resolve()
   break
 if not cg.is_relative_to(mount) or not (cg/'cpu.stat').is_file(): raise RuntimeError('metrics')
 # Unlimited quota still has a CPU affinity limit. Finite ancestor quotas
 # can further constrain the capacity available to this cgroup.
 capacity=len(os.sched_getaffinity(0))
 for group in (cg,*cg.parents):
  if not group.is_relative_to(mount): break
  limit=group/'cpu.max'
  if limit.is_file():
   quota,period=limit.read_text().split()
   if quota!='max': capacity=min(capacity,int(quota)/int(period))
 if capacity<=0: raise RuntimeError('metrics')
 def usage(): return int(dict(x.split() for x in (cg/'cpu.stat').read_text().splitlines())['usage_usec'])
 start=usage(); before=time.monotonic(); time.sleep(0.25)
 utilization=(usage()-start)/((time.monotonic()-before)*1000000*capacity)
 if utilization<0: raise RuntimeError('metrics')
 return {'available':True,'cpuPercent':round(utilization*100,1),'busy':utilization>=0.8}
`;
function pathArg(args: Record<string, unknown>) {
  const value = args.path;
  if (
    typeof value !== "string" ||
    !value ||
    value.length > 500 ||
    /[\\\0]/.test(value) ||
    value.startsWith("/") ||
    value
      .split("/")
      .some((x) => x === ".." || x === ".home" || x === ".openlabs-runs")
  ) {
    throw new Error("Invalid workspace path");
  }
  return `base64.b64decode('${b64(value)}').decode()`;
}
export async function executeCodeTool(
  name: string,
  input: unknown,
): Promise<unknown> {
  const args = (
    input && typeof input === "object" && !Array.isArray(input) ? input : {}
  ) as Record<string, unknown>;
  if (name === "machine_status") {
    return exec(`${prelude + cpu}\nprint(json.dumps(sample()))`);
  }
  if (name === "code_write" || name === "code_open") {
    const relative = pathArg(args);
    if (name === "code_write") {
      if (
        typeof args.content !== "string" ||
        Buffer.byteLength(args.content) > 1_000_000
      ) {
        throw new Error("Invalid file content");
      }
      return exec(
        `${prelude}\np=safe(${relative})\np.parent.mkdir(parents=True,exist_ok=True)\nfd=os.open(p,os.O_WRONLY|os.O_CREAT|os.O_TRUNC|os.O_NOFOLLOW,0o600)\nwith os.fdopen(fd,'wb') as f: f.write(base64.b64decode('${b64(
          args.content,
        )}'))\nprint(json.dumps({'written':True}))`,
      );
    }
    return exec(
      `${prelude}\np=safe(${relative})\nsockets=list(pathlib.Path('/tmp').glob('vscode-ipc-*.sock'))\nif not sockets: raise RuntimeError('editor unavailable')\nenv=dict(os.environ,HOME=str(safe('.home')),VSCODE_IPC_HOOK_CLI=str(max(sockets,key=lambda p:p.stat().st_mtime)))\nsubprocess.run(['/tmp/code-server-4.146.0-linux-amd64/bin/code-server','--user-data-dir',str(safe('.home/.local/share/code-server')),'--extensions-dir',str(safe('.home/.local/share/code-server/extensions')),'--reuse-window',str(p)],env=env,check=True,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)\nprint(json.dumps({'opened':True}))`,
    );
  }
  if (name === "editor_setup") {
    const token = process.env.OPENLABS_TOKEN;
    if (!token) {
      throw fail();
    }
    await createOpenLabsClient({ token }).prepareVSCode();
    return exec(
      `${prelude}\nimport shutil\nif not shutil.which('tmux'):\n subprocess.run(['sudo','apt-get','update'],check=True,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)\n subprocess.run(['sudo','apt-get','install','-y','tmux'],check=True,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)\nsubprocess.run(['tmux','new-session','-d','-s','main','-c',str(root)],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)\np=safe('.home/.local/share/code-server/User/settings.json')\np.parent.mkdir(parents=True,exist_ok=True)\nsettings=json.loads(p.read_text()) if p.exists() else {}\nsettings.update({'terminal.integrated.profiles.linux':{'OpenLabs tmux':{'path':'tmux','args':['new-session','-A','-s','main']}},'terminal.integrated.defaultProfile.linux':'OpenLabs tmux'})\np.write_text(json.dumps(settings))\nprint(json.dumps({'ready':True,'session':'main'}))`,
    );
  }
  if (name !== "code_run") {
    throw new Error("Unknown code tool");
  }
  let runId: string;
  if (args.runId !== undefined) {
    if (typeof args.runId !== "string" || !/^[a-f0-9-]{36}$/.test(args.runId)) {
      throw new Error("Invalid run ID");
    }
    runId = args.runId;
  } else {
    if (
      typeof args.command !== "string" ||
      !args.command.trim() ||
      args.command.length > 20000
    ) {
      throw new Error("Invalid command");
    }
    const status = await exec(`${prelude + cpu}\nprint(json.dumps(sample()))`);
    if (status.available !== true || status.busy !== false) {
      throw new Error("Sandbox CPU busy or unavailable");
    }
    runId = randomUUID();
    const script = `#!/bin/bash\ncd '${ROOT}'\nset -o pipefail\n(\n${args.command}\n) 2>&1 | tee '${ROOT}/.openlabs-runs/${runId}/output'\nprintf '%s' "\${PIPESTATUS[0]}" > '${ROOT}/.openlabs-runs/${runId}/exit'\n`;
    await exec(
      `${prelude}\nruns=safe('.openlabs-runs'); runs.mkdir(exist_ok=True)\nimport fcntl\nguard=open(runs/'guard','w'); fcntl.flock(guard,fcntl.LOCK_EX|fcntl.LOCK_NB)\nlock=runs/'active'\nif lock.exists():\n old=lock.read_text().strip()\n if not (runs/old/'exit').exists(): raise RuntimeError('run active')\np=safe('.openlabs-runs/${runId}'); p.mkdir()\nlock.write_text('${runId}')\nscript=p/'run.sh'; script.write_bytes(base64.b64decode('${b64(
        script,
      )}'))\nsubprocess.run(['tmux','new-session','-d','-s','main','-c',str(root)],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)\nsubprocess.run(['tmux','send-keys','-t','main','-l','bash '+str(script)],check=True)\nsubprocess.run(['tmux','send-keys','-t','main','Enter'],check=True)\nprint('{}')`,
    );
  }
  return exec(
    `${prelude}\np=safe('.openlabs-runs/${runId}')\nif not p.is_dir(): raise RuntimeError('run missing')\nfor attempt in range(4):\n if (p/'exit').exists(): break\n time.sleep(0.25)\nfinished=(p/'exit').exists()\noutput=p/'output'\ntext=''\nif output.exists():\n with output.open('rb') as f:\n  f.seek(max(0,output.stat().st_size-12000)); text=f.read(12000).decode('utf-8','replace')\nprint(json.dumps({'runId':'${runId}','finished':finished,'exitCode':int((p/'exit').read_text()) if finished else None,'output':text}))`,
  );
}
