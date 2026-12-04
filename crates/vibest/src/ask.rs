use std::fmt::Write as _;
use std::io::{self, BufRead, IsTerminal, Write};
use std::os::fd::{AsRawFd, RawFd};
use std::time::{Duration, Instant};

use crate::rpc::{write_stderr_line, write_stdout_line};

pub const DEFAULT_PROMPT_TIMEOUT: Duration = Duration::from_secs(120);

pub trait Ui {
    fn is_interactive(&self) -> bool;
    fn ask_choice(&mut self, prompt: &str, choices: &[String]) -> Option<usize>;
    fn ask_confirm(&mut self, prompt: &str, default_yes: bool) -> bool;
    fn write_stdout(&mut self, line: &str);
    fn write_stderr(&mut self, line: &str);
}

pub struct TerminalUi;

impl Ui for TerminalUi {
    fn is_interactive(&self) -> bool {
        is_interactive()
    }

    fn ask_choice(&mut self, prompt: &str, choices: &[String]) -> Option<usize> {
        ask_choice(prompt, choices)
    }

    fn ask_confirm(&mut self, prompt: &str, default_yes: bool) -> bool {
        ask_confirm(prompt, default_yes)
    }

    fn write_stdout(&mut self, line: &str) {
        write_stdout_line(line);
    }

    fn write_stderr(&mut self, line: &str) {
        write_stderr_line(line);
    }
}

pub fn is_interactive() -> bool {
    io::stdin().is_terminal() && io::stdout().is_terminal()
}

fn poll_readable(fd: RawFd, deadline: Instant) -> io::Result<bool> {
    loop {
        let now = Instant::now();
        if now >= deadline {
            return Ok(false);
        }
        let remaining_ms = deadline
            .saturating_duration_since(now)
            .as_millis()
            .min(i32::MAX as u128) as i32;
        let mut fds = libc::pollfd {
            fd,
            events: libc::POLLIN,
            revents: 0,
        };
        let ready = unsafe { libc::poll(&mut fds, 1, remaining_ms.max(1)) };
        if ready > 0 {
            return Ok(true);
        }
        if ready == 0 {
            return Ok(false);
        }
        let err = io::Error::last_os_error();
        if err.kind() != io::ErrorKind::Interrupted {
            return Err(err);
        }
    }
}

pub fn read_line_fd_timeout(fd: RawFd, timeout: Duration) -> Option<String> {
    let deadline = Instant::now() + timeout;
    let mut bytes = Vec::new();
    let mut byte = [0u8; 1];
    loop {
        if !poll_readable(fd, deadline).ok()? {
            return None;
        }
        let read = unsafe { libc::read(fd, byte.as_mut_ptr().cast(), 1) };
        if read < 0 {
            let err = io::Error::last_os_error();
            if err.kind() == io::ErrorKind::Interrupted {
                continue;
            }
            return None;
        }
        if read == 0 {
            if bytes.is_empty() {
                return None;
            }
            break;
        }
        if byte[0] == b'\n' {
            break;
        }
        bytes.push(byte[0]);
    }
    if bytes.last() == Some(&b'\r') {
        bytes.pop();
    }
    String::from_utf8(bytes).ok()
}

pub fn ask_line_timeout(prompt: &str, timeout: Duration) -> Option<String> {
    let mut stdout = io::stdout().lock();
    let _ = stdout
        .write_all(prompt.as_bytes())
        .and_then(|()| stdout.flush());
    drop(stdout);
    read_line_fd_timeout(io::stdin().as_raw_fd(), timeout)
}

pub fn ask_line_with(
    prompt: &str,
    reader: &mut impl BufRead,
    writer: &mut impl Write,
) -> Option<String> {
    let _ = writer
        .write_all(prompt.as_bytes())
        .and_then(|()| writer.flush());
    let mut line = String::new();
    let bytes = reader.read_line(&mut line).ok()?;
    if bytes == 0 {
        return None;
    }
    if line.ends_with('\n') {
        line.pop();
        if line.ends_with('\r') {
            line.pop();
        }
    }
    Some(line)
}

pub fn ask_line(prompt: &str) -> Option<String> {
    ask_line_timeout(prompt, DEFAULT_PROMPT_TIMEOUT)
}

fn format_choice_prompt<S: AsRef<str>>(prompt: &str, choices: &[S]) -> String {
    let mut out = String::from(prompt);
    out.push('\n');
    for (index, choice) in choices.iter().enumerate() {
        let _ = writeln!(out, "  {}. {}", index + 1, choice.as_ref());
    }
    out.push_str("Choose [1]: ");
    out
}

fn parse_choice_index(answer: &str, len: usize) -> Option<usize> {
    if answer.is_empty() {
        return (len > 0).then_some(0);
    }
    if !answer.bytes().all(|byte| byte.is_ascii_digit()) {
        return None;
    }
    let picked = answer.parse::<usize>().ok()?.checked_sub(1)?;
    (picked < len).then_some(picked)
}

pub fn ask_choice_with<S: AsRef<str>>(
    prompt: &str,
    choices: &[S],
    reader: &mut impl BufRead,
    writer: &mut impl Write,
) -> Option<usize> {
    if choices.is_empty() {
        return None;
    }
    let full_prompt = format_choice_prompt(prompt, choices);
    loop {
        let line = ask_line_with(&full_prompt, reader, writer)?;
        if let Some(picked) = parse_choice_index(line.trim(), choices.len()) {
            return Some(picked);
        }
    }
}

pub fn ask_choice_timeout<S: AsRef<str>>(
    prompt: &str,
    choices: &[S],
    timeout: Duration,
) -> Option<usize> {
    if choices.is_empty() {
        return None;
    }
    let full_prompt = format_choice_prompt(prompt, choices);
    loop {
        let line = ask_line_timeout(&full_prompt, timeout)?;
        if let Some(picked) = parse_choice_index(line.trim(), choices.len()) {
            return Some(picked);
        }
    }
}

pub fn ask_choice<S: AsRef<str>>(prompt: &str, choices: &[S]) -> Option<usize> {
    ask_choice_timeout(prompt, choices, DEFAULT_PROMPT_TIMEOUT)
}

pub fn parse_confirm_answer(line: Option<&str>, default_yes: bool) -> bool {
    let Some(line) = line else {
        return false;
    };
    let answer = line.trim();
    if answer.is_empty() {
        return default_yes;
    }
    answer.eq_ignore_ascii_case("y") || answer.eq_ignore_ascii_case("yes")
}

pub fn ask_confirm_with(
    prompt: &str,
    default_yes: bool,
    reader: &mut impl BufRead,
    writer: &mut impl Write,
) -> bool {
    let suffix = if default_yes { "[Y/n]" } else { "[y/N]" };
    let full_prompt = format!("{prompt} {suffix}: ");
    parse_confirm_answer(
        ask_line_with(&full_prompt, reader, writer).as_deref(),
        default_yes,
    )
}

pub fn ask_confirm_timeout(prompt: &str, default_yes: bool, timeout: Duration) -> bool {
    let suffix = if default_yes { "[Y/n]" } else { "[y/N]" };
    let full_prompt = format!("{prompt} {suffix}: ");
    parse_confirm_answer(
        ask_line_timeout(&full_prompt, timeout).as_deref(),
        default_yes,
    )
}

pub fn ask_yes_no(question: &str, timeout: Duration, default_yes: bool) -> bool {
    parse_confirm_answer(ask_line_timeout(question, timeout).as_deref(), default_yes)
}

pub fn ask_confirm(prompt: &str, default_yes: bool) -> bool {
    ask_confirm_timeout(prompt, default_yes, DEFAULT_PROMPT_TIMEOUT)
}

pub fn line_diff(before: &str, after: &str) -> Vec<String> {
    fn split(text: &str) -> Vec<&str> {
        text.strip_suffix('\n')
            .unwrap_or(text)
            .split('\n')
            .collect()
    }
    let a = if before.is_empty() {
        Vec::new()
    } else {
        split(before)
    };
    let b = split(after);

    let rows = a.len() + 1;
    let cols = b.len() + 1;
    let mut common = vec![0usize; rows * cols];

    for i in (0..a.len()).rev() {
        for j in (0..b.len()).rev() {
            common[i * cols + j] = if a[i] == b[j] {
                common[(i + 1) * cols + (j + 1)] + 1
            } else {
                common[(i + 1) * cols + j].max(common[i * cols + (j + 1)])
            };
        }
    }

    let mut lines = Vec::new();
    let mut i = 0;
    let mut j = 0;

    while i < a.len() || j < b.len() {
        if i < a.len() && j < b.len() && a[i] == b[j] {
            lines.push(format!(" {}", a[i]));
            i += 1;
            j += 1;
        } else if j < b.len()
            && (i == a.len() || common[i * cols + (j + 1)] >= common[(i + 1) * cols + j])
        {
            lines.push(format!("+{}", b[j]));
            j += 1;
        } else {
            lines.push(format!("-{}", a[i]));
            i += 1;
        }
    }

    lines
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    #[test]
    fn ask_choice_selects_default_and_explicit_options_and_reprompts_on_invalid() {
        let mut out = Vec::new();
        let mut input = Cursor::new(b"\n");
        assert_eq!(
            ask_choice_with("Pick", &["alpha", "beta"], &mut input, &mut out),
            Some(0)
        );
        assert_eq!(
            String::from_utf8(out).expect("utf8"),
            "Pick\n  1. alpha\n  2. beta\nChoose [1]: "
        );

        let mut out = Vec::new();
        let mut input = Cursor::new(b"9\n0\nx\n-1\n+1\n9999999999999999999999999\n 2 \r\n");
        assert_eq!(
            ask_choice_with("Pick", &["alpha", "beta"], &mut input, &mut out),
            Some(1)
        );
        let rendered = String::from_utf8(out).expect("utf8");
        assert_eq!(rendered.matches("Choose [1]: ").count(), 7);
    }

    #[test]
    fn ask_choice_returns_none_on_eof_or_empty_choices() {
        let mut out = Vec::new();
        let mut eof = Cursor::new(b"");
        assert_eq!(
            ask_choice_with("Pick", &["a", "b"], &mut eof, &mut out),
            None
        );

        let mut out = Vec::new();
        let mut invalid_then_eof = Cursor::new(b"99\n");
        assert_eq!(
            ask_choice_with("Pick", &["a", "b"], &mut invalid_then_eof, &mut out),
            None
        );

        let mut out = Vec::new();
        let mut unused = Cursor::new(b"1\n");
        let empty: &[&str] = &[];
        assert_eq!(ask_choice_with("Pick", empty, &mut unused, &mut out), None);
        assert!(out.is_empty());
    }

    #[test]
    fn ask_confirm_handles_defaults_case_insensitivity_and_eof() {
        for (input_bytes, default_yes, expected, expected_prompt) in [
            (&b"\n"[..], false, false, "Apply? [y/N]: "),
            (&b"   \r\n"[..], true, true, "Save? [Y/n]: "),
            (&b"y\n"[..], false, true, "Apply? [y/N]: "),
            (&b"Y\n"[..], false, true, "Apply? [y/N]: "),
            (&b"yes\n"[..], false, true, "Apply? [y/N]: "),
            (&b"  YeS \n"[..], false, true, "Apply? [y/N]: "),
            (&b"n\n"[..], true, false, "Save? [Y/n]: "),
            (&b"no\n"[..], true, false, "Save? [Y/n]: "),
            (&b"ye\n"[..], true, false, "Save? [Y/n]: "),
            (&b"yess\n"[..], true, false, "Save? [Y/n]: "),
            (&b""[..], false, false, "Apply? [y/N]: "),
            (&b""[..], true, false, "Save? [Y/n]: "),
        ] {
            let prompt = if default_yes { "Save?" } else { "Apply?" };
            let mut input = Cursor::new(input_bytes);
            let mut out = Vec::new();
            assert_eq!(
                ask_confirm_with(prompt, default_yes, &mut input, &mut out),
                expected,
                "case {:?} default_yes={default_yes}",
                String::from_utf8_lossy(input_bytes)
            );
            assert_eq!(String::from_utf8(out).expect("utf8"), expected_prompt);
        }
    }

    #[test]
    fn pasted_multiline_answers_flow_across_consecutive_prompts() {
        let mut input = Cursor::new(b"2\ny\n1\n\n");
        let mut out = Vec::new();
        assert_eq!(
            ask_choice_with("Runtime?", &["herdr", "hc"], &mut input, &mut out),
            Some(1)
        );
        assert!(ask_confirm_with(
            "Save runtime?",
            false,
            &mut input,
            &mut out
        ));
        assert_eq!(
            ask_choice_with("Harness?", &["claude", "pi"], &mut input, &mut out),
            Some(0)
        );
        assert!(ask_confirm_with(
            "Save harness?",
            true,
            &mut input,
            &mut out
        ));
    }

    #[test]
    fn line_diff_matches_typescript_lcs_semantics() {
        assert_eq!(
            line_diff("", "{\n  \"entries\": []\n}\n"),
            vec!["+{", "+  \"entries\": []", "+}"]
        );
        assert_eq!(line_diff("", ""), vec!["+"]);
        assert_eq!(line_diff("a\nb\n", "a\nb\n"), vec![" a", " b"]);
        assert_eq!(
            line_diff("{\"entries\":[]}", "{\"entries\":[{\"path\":\"/p\"}]}"),
            vec!["+{\"entries\":[{\"path\":\"/p\"}]}", "-{\"entries\":[]}"]
        );
        assert_eq!(
            line_diff("keep\nold\nend\n", "keep\nnew\nend\n"),
            vec![" keep", "+new", "-old", " end"]
        );
        assert_eq!(
            line_diff("a\nb\nc\n", "a\nc\nd\n"),
            vec![" a", "-b", " c", "+d"]
        );
        assert_eq!(line_diff("a\n\n", "a\n"), vec![" a", "-"]);
        assert_eq!(line_diff("a\n", ""), vec!["+", "-a"]);
    }

    #[test]
    fn read_line_fd_timeout_returns_none_on_timeout_and_preserves_pasted_lines() {
        use std::os::unix::net::UnixStream;

        let (reader, mut writer) = UnixStream::pair().expect("unix stream pair");
        assert_eq!(
            read_line_fd_timeout(reader.as_raw_fd(), Duration::from_millis(30)),
            None
        );

        writer.write_all(b"1\r\ny\n").expect("write pasted lines");
        assert_eq!(
            read_line_fd_timeout(reader.as_raw_fd(), Duration::from_secs(1)),
            Some("1".to_string())
        );
        assert_eq!(
            read_line_fd_timeout(reader.as_raw_fd(), Duration::from_secs(1)),
            Some("y".to_string())
        );

        drop(writer);
        assert_eq!(
            read_line_fd_timeout(reader.as_raw_fd(), Duration::from_secs(1)),
            None
        );
    }
}
