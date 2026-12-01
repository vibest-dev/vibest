use std::env;
use std::io::{self, Read};
use std::process::ExitCode;

use vibest_hook::{HookEnv, run};

fn main() -> ExitCode {
    let args: Vec<String> = env::args().skip(1).collect();
    let mut body = Vec::new();
    let _ = io::stdin().read_to_end(&mut body);

    let env = HookEnv::from_process_env();
    let mut stdout = io::stdout().lock();
    let mut stderr = io::stderr().lock();
    let code = run(&args, &env, &body, &mut stdout, &mut stderr);

    ExitCode::from(code)
}
