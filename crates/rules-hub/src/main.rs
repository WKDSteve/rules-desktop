//! The commands of rules-desktop (the program `rules-hub`; `install` makes it the command `rules-desktop`): those
//! every hub app shares (`appkit_hub::cli`: `start`, `stop`/`quit`, `restart`, `status`, `open`, `link`, `logs`,
//! `paths`, `version`, `help`) and its own (`serve`, `autostart`, `install`, `uninstall`). Without an argument (a
//! double click) it starts the hub in the background and opens the browser.
//!
//! Exit codes: 0 done, 1 failed (`status`: the hub does not run), 2 wrong arguments.
//!
//! The release build is a window program (appkit `docs/PROCESSES.md`, "A hub is a window program"): Windows
//! opens no console window for the link, the login entry or a double click, and from a terminal it attaches to
//! the terminal's console. A debug build stays a console program.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use appkit_hub::background::Background;
use appkit_hub::program::{self, Failed, Program, Step, Words};
use rules_hub::app::{self, ServeOptions};
use rules_hub::place::Place;
use rules_hub::{background, IDENTITY};

/// The commands of rules-desktop that are not common to the hub apps, by the name `help <command>` takes.
///
/// `open --rule` is a place another app of the family asks for. `help open` names the word, which is how that app
/// learns that the installed program knows it.
const OWN: [(&str, &str); 5] = [
    (
        "open",
        "  rules-desktop open --rule <id>              the page in the browser at that rule\n",
    ),
    (
        "serve",
        "  rules-desktop serve [--port <1024-65535>]   run the hub in this terminal until Ctrl-C
                                              (without --port: RULES_DESKTOP_PORT, else port of
                                              config.json, else 17616)\n",
    ),
    (
        "autostart",
        "  rules-desktop autostart on|off|status       start the hub with your login (Windows: a link in the
                                              Startup folder; Linux: autostart entry; macOS: launch agent)\n",
    ),
    (
        "install",
        "  rules-desktop install [--autostart] [--shortcut] [--no-path]
                                              copy this program to a fixed place (a build then does
                                              not fight the running hub for the file) and make the
                                              command `rules-desktop` for every new terminal; the
                                              Start menu gets a link, --shortcut adds one on the
                                              desktop; --no-path leaves your PATH alone\n",
    ),
    (
        "uninstall",
        "  rules-desktop uninstall [--purge-settings]  stop the hub, take away the login entry, the link and
                                              the command; --purge-settings also removes the settings
                                              (never the rule sets); the program file is left for the
                                              script\n",
    ),
];

/// What the program says about itself.
const WORDS: Words = Words {
    identity: &IDENTITY,
    own: &OWN,
    also: &[],
    after: "\nThe hub in the background has no window (its log: rules-desktop logs). It ends itself a while after the
last page closed (ten minutes; RULES_DESKTOP_ALONE_SECS, 1 to 86400 seconds, sets another time), unless it starts
with your login, a device is paired, keep_running is set in config.json or what started it asks for it
(RULES_DESKTOP_STAY, as hub-desktop sets it).
A hub that `start --open` or `open` started is stopped again when the page cannot be opened.
Exit codes: 0 done, 1 failed (status: the hub does not run), 2 wrong arguments.",
};

/// rules-hub as a program; the common commands are the kit's (`appkit_hub::program`).
struct Rules;

impl Program for Rules {
    fn app(&self) -> &Background<'static> {
        &background::APP
    }

    fn words(&self) -> Words {
        WORDS
    }

    fn version_line(&self) -> String {
        rules_hub::version_line()
    }

    fn link(&self) -> Step<'_, Result<String, String>> {
        Box::pin(app::open())
    }

    fn is_place(&self, text: &str) -> bool {
        app::is_place(text)
    }

    fn own<'a>(&'a self, args: &'a [String]) -> Step<'a, Result<i32, Failed>> {
        Box::pin(async move { run_own(args).await.map(|()| 0) })
    }
}

/// `open --rule <id>`: the hub in the background, then its page in the browser at that rule. The page shows the
/// rule; nothing is written.
async fn open_place(place: Place) -> Result<(), String> {
    let started = background::start().await?;
    let page = async { Rules.show(&app::open_at(&place).await?) };
    Rules.open_after(started, Box::pin(page)).await
}

/// The commands of rules-desktop itself.
async fn run_own(args: &[String]) -> Result<(), Failed> {
    let Some((command, rest)) = args.split_first() else {
        return Err(WORDS.wrong());
    };
    match command.as_str() {
        "open" => match rest {
            [word, id] if word == "--rule" => {
                let place = Place::rule(id).map_err(Failed::usage)?;
                Box::pin(open_place(place)).await?;
            }
            _ => return Err(WORDS.wrong()),
        },
        "serve" => {
            let port = program::port_words(&WORDS, rest)?;
            Box::pin(app::serve(ServeOptions { port })).await?;
        }
        "install" => {
            let opts = program::install_words(&WORDS, rest, |_| false)?;
            print!("{}", Box::pin(background::install(opts)).await?);
        }
        "uninstall" => {
            let opts = program::uninstall_words(&WORDS, rest)?;
            print!("{}", Box::pin(background::uninstall(opts)).await?);
        }
        "autostart" => {
            let what = program::autostart_word(&WORDS, rest)?;
            print!("{}", background::autostart(what)?);
        }
        _ => return Err(WORDS.wrong()),
    }
    Ok(())
}

fn main() {
    // First, before the runtime: on Linux and macOS this program is also the watcher of the process group of each
    // child it starts (started with `--appkit-child-watcher`, it only waits and never returns here); docs/PROCESSES.md
    // of appkit.
    appkit_core::child::watcher_main();
    hub_main();
}

#[tokio::main]
async fn hub_main() {
    program::run_main(&Rules).await;
}

#[cfg(test)]
mod tests {
    use super::WORDS;
    use appkit_hub::background::{alone_grace, has_order, stay_var};
    use appkit_hub::env::Env;
    use rules_hub::background::APP;
    use rules_hub::IDENTITY;
    use std::time::Duration;

    #[test]
    fn the_help_of_serve_says_where_the_port_comes_from() {
        let serve = WORDS.help_of("serve").unwrap();
        for word in [IDENTITY.var("PORT"), IDENTITY.default_port.to_string()] {
            assert!(serve.contains(&word), "{word}: {serve}");
        }
    }

    #[test]
    fn the_usage_names_what_keeps_a_hub_in_the_background() {
        let text = WORDS.usage();
        // The starter's word is an order to stay, so the help lists it.
        let stay = stay_var(&IDENTITY);
        let tests = IDENTITY.var("NO_LOGIN_SYNC");
        let env = Env::from_pairs([(stay.as_str(), "1"), (tests.as_str(), "1")]);
        assert!(has_order(&APP, &env, false, 0));
        assert!(text.contains(&stay), "{stay}: {text}");

        // The time alone: its variable and the range it takes.
        let alone = IDENTITY.var("ALONE_SECS");
        let grace = |value: &str| alone_grace(&APP, &Env::from_pairs([(alone.as_str(), value)]));
        let unset = grace("0");
        assert_eq!(unset, Duration::from_secs(10 * 60));
        assert_eq!(grace("86401"), unset);
        assert_eq!(grace("1"), Duration::from_secs(1));
        assert_eq!(grace("86400"), Duration::from_secs(86_400));
        assert!(text.contains("ten minutes"), "{text}");
        let range = format!("{alone}, 1 to 86400 seconds");
        assert!(text.contains(&range), "{range}: {text}");
    }

    /// The kit starts a hub with the login through a link in the Startup folder (appkit-hub `background`).
    #[test]
    fn the_help_of_autostart_names_the_link_in_the_startup_folder() {
        let text = WORDS.help_of("autostart").unwrap();
        let words = text.split_whitespace().collect::<Vec<_>>().join(" ");
        assert!(words.contains("a link in the Startup folder"), "{text}");
        assert!(!words.contains("Run key"), "{text}");
    }
}
