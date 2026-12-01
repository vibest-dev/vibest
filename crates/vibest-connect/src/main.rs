use std::env;
use std::io::{self, Write};
use std::process::ExitCode;

fn main() -> ExitCode {
    if env::args_os().len() > 1 {
        let _ = io::stderr().write_all(b"usage: vibest connect\n");
        return ExitCode::from(2);
    }

    match vibest_connect::run_from_stdio() {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            let _ = writeln!(io::stderr(), "{error}");
            ExitCode::FAILURE
        }
    }
}
