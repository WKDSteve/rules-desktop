//! A place of the page another app of the family asks for: `rules-desktop open --rule <id>` opens the page at that
//! rule (testing-desktop does, for the rule a finding names). The link of `open` names the place after the pairing
//! code, `#pair=<code>&view=rules&rule=<id>`; the page reads it as it reads its own address (`ui/src/lib/app.svelte.ts`,
//! `routeNav`). The link only names a view: nothing is written, and whether the rule is there the page finds out.

/// The longest id a link names (the engine's limit for an id, `routes::MAX_ID_BYTES`).
const MAX_ID: usize = 100;

/// Where the page opens.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Place {
    /// The rule of this id, in the view of the rules.
    Rule(String),
}

/// An id as a link may carry it: letters, digits, `.`, `_`, `-`, beginning with a letter or a digit (`LUA-01`,
/// `NEW-48`). The page takes any id the engine gave a rule; a link from another app takes only this plain form,
/// which needs no escaping in a fragment and cannot be taken for an option.
fn is_plain_id(id: &str) -> bool {
    (1..=MAX_ID).contains(&id.len())
        && id.as_bytes()[0].is_ascii_alphanumeric()
        && !id.contains("..")
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
}

impl Place {
    /// The rule `id`.
    ///
    /// # Errors
    ///
    /// `id` is not a plain id: a text for the person at the terminal.
    pub fn rule(id: &str) -> Result<Self, String> {
        if is_plain_id(id) {
            Ok(Self::Rule(id.to_owned()))
        } else {
            Err(format!(
                "--rule must be the id of a rule (letters, digits, . _ -, at most {MAX_ID}), not {id:?}"
            ))
        }
    }

    /// The part of the fragment that names the place.
    #[must_use]
    pub fn fragment(&self) -> String {
        match self {
            Self::Rule(id) => format!("&view=rules&rule={id}"),
        }
    }

    /// The place a fragment part names, read back the way [`Place::fragment`] writes it; `None` for anything else.
    #[must_use]
    pub fn read(tail: &str) -> Option<Self> {
        let place = Self::rule(tail.strip_prefix("view=rules&rule=")?).ok()?;
        (place.fragment() == format!("&{tail}")).then_some(place)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_place_is_read_back_as_it_was_written_and_nothing_else_is_one() {
        for id in ["LUA-01", "NEW-48", "a", "x_1.2-b"] {
            let place = Place::rule(id).unwrap();
            let fragment = place.fragment();
            assert_eq!(Place::read(&fragment[1..]), Some(place));
        }
        for tail in [
            "",
            "rule=LUA-01",
            "view=rules",
            "view=rules&rule=",
            "view=families&rule=LUA-01",
            "view=rules&rule=LUA-01&x=1",
            "view=rules&rule=LUA 01",
            "view=rules&rule=LUA%2D01",
            "view=rules&rule=-x",
            "view=rules&rule=../x",
            "view=rules&rule=a/b",
        ] {
            assert_eq!(Place::read(tail), None, "{tail:?}");
        }
    }

    #[test]
    fn only_a_plain_id_is_a_rule_of_a_link() {
        assert!(Place::rule(&"x".repeat(MAX_ID)).is_ok());
        assert!(Place::rule(&"x".repeat(MAX_ID + 1)).is_err());
        for id in [
            "", "-rule", "--port", ".x", "_x", "a b", "a#b", "a&b", "a=b", "a\n", "ä",
        ] {
            assert!(Place::rule(id).is_err(), "{id:?}");
        }
    }
}
