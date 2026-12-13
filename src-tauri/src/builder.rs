//! Only files that round-trip through this writer can be edited in place.
use crate::{library, zwo};
use serde::{Deserialize, Serialize};
use sha1::{Digest, Sha1};
use std::fmt::Write as _;
use std::fs;
use std::io::Write;
use std::path::Path;
use std::sync::Mutex;

const FOLDER: &str = "My Workouts";
const MARK: &str = "<workout_file>\n  <!-- zwoTrainer:1 ";
const CHANGED: &str = "Workout changed. Save a copy.";
const INVALID: &str = "Check workout blocks and duration.";

#[derive(Deserialize, Serialize)]
pub struct Document {
    name: String,
    blocks: Vec<Block>,
    // No rider information belongs in a shared workout.
    generator: Option<Recipe>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Recipe {
    category: String,
    dur_min: u32,
    intensity: u8,
    cadence: bool,
    seed: u32,
}

#[derive(Deserialize, Serialize)]
struct Block {
    repeat: u32,
    steps: Vec<Step>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Step {
    #[serde(rename = "type")]
    kind: String,
    duration: u32,
    p0: Option<f64>,
    p1: Option<f64>,
    cadence: Option<u32>,
    cadence_low: Option<u32>,
    cadence_high: Option<u32>,
    texts: Vec<Cue>,
}

#[derive(Deserialize, Serialize)]
struct Cue {
    t: f64,
    msg: String,
}

#[derive(Deserialize, Serialize)]
pub struct Source {
    file: String,
    revision: String,
}

#[derive(Serialize)]
pub struct Editor {
    document: Document,
    source: Source,
}

fn escape(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\n', "&#10;")
        .replace('\r', "&#13;")
        .replace('\t', "&#9;")
}

fn encode(doc: &Document) -> Result<String, String> {
    let limit = library::MAX_ZWO_BYTES as usize;
    if doc.name.trim().is_empty() || doc.name.len() > 400 || doc.blocks.is_empty() {
        return Err(INVALID.into());
    }
    let meta = serde_json::to_string(doc)
        .map_err(|e| e.to_string())?
        .replace("--", "\\u002d\\u002d")
        .replace('<', "\\u003c");
    if meta.len() > limit {
        return Err(INVALID.into());
    }
    let mut xml = format!(
        "{MARK}{meta} -->\n  <name>{}</name>\n  <sportType>bike</sportType>\n  <workout>\n",
        escape(&doc.name)
    );
    let mut total = 0u32;
    for block in &doc.blocks {
        if block.steps.is_empty() || !(1..=zwo::MAX_REPS).contains(&block.repeat) {
            return Err(INVALID.into());
        }
        let mut group = String::new();
        for step in &block.steps {
            if !(1..=zwo::MAX_ELEMENT_SECS).contains(&step.duration) {
                return Err(INVALID.into());
            }
            total = total.saturating_add(step.duration * block.repeat);
            if total > zwo::MAX_WORKOUT_SECS {
                return Err(INVALID.into());
            }
            let tag = match step.kind.as_str() {
                "steady" | "recovery" => "SteadyState",
                "warmup" => "Warmup",
                "ramp" => "Ramp",
                "cooldown" => "Cooldown",
                "freeride" => "FreeRide",
                "maxeffort" => "MaxEffort",
                _ => return Err(INVALID.into()),
            };
            write!(group, "    <{tag} Duration=\"{}\"", step.duration).unwrap();
            match (tag, step.p0, step.p1) {
                ("FreeRide" | "MaxEffort", None, None) => (),
                ("FreeRide" | "MaxEffort", _, _) => return Err(INVALID.into()),
                (_, Some(a), Some(b)) if (0.0..=5.0).contains(&a) && (0.0..=5.0).contains(&b) => {
                    if tag == "SteadyState" {
                        if a != b {
                            return Err(INVALID.into());
                        }
                        write!(group, " Power=\"{a}\"").unwrap();
                    } else {
                        write!(group, " PowerLow=\"{a}\" PowerHigh=\"{b}\"").unwrap();
                    }
                }
                _ => return Err(INVALID.into()),
            }
            match (step.cadence_low, step.cadence_high, step.cadence) {
                (Some(l), Some(h), _) if l > 0 && l <= h && h <= 300 => {
                    write!(group, " CadenceLow=\"{l}\" CadenceHigh=\"{h}\"").unwrap()
                }
                (None, None, Some(c @ 1..=300)) => write!(group, " Cadence=\"{c}\"").unwrap(),
                (None, None, None) => (),
                _ => return Err(INVALID.into()),
            }
            if step.texts.is_empty() {
                group.push_str("/>\n");
            } else {
                group.push_str(">\n");
                for cue in &step.texts {
                    if !(0.0..step.duration as f64).contains(&cue.t) || cue.msg.trim().is_empty() {
                        return Err(INVALID.into());
                    }
                    writeln!(
                        group,
                        "      <textevent timeoffset=\"{}\" message=\"{}\"/>",
                        cue.t,
                        escape(&cue.msg)
                    )
                    .unwrap();
                }
                writeln!(group, "    </{tag}>").unwrap();
            }
        }
        if group.len() > (limit - xml.len().min(limit)) / block.repeat as usize {
            return Err(INVALID.into());
        }
        for _ in 0..block.repeat {
            xml.push_str(&group);
        }
    }
    xml.push_str("  </workout>\n</workout_file>\n");
    if xml.len() > limit {
        return Err(INVALID.into());
    }
    Ok(xml)
}

fn revision(xml: &str) -> String {
    use base64::Engine;
    base64::engine::general_purpose::STANDARD.encode(Sha1::digest(xml.as_bytes()))
}

pub fn marked(file: &str, xml: &str) -> bool {
    file.starts_with("My Workouts/") && file.matches('/').count() == 1 && xml.starts_with(MARK)
}

pub fn editor(file: &str, xml: &str) -> Option<Editor> {
    if !marked(file, xml) {
        return None;
    }
    let meta = xml.strip_prefix(MARK)?.split_once(" -->")?.0;
    let document = serde_json::from_str(meta).ok()?;
    if encode(&document).ok()? != xml {
        return None;
    }
    Some(Editor {
        document,
        source: Source {
            file: file.into(),
            revision: revision(xml),
        },
    })
}

fn filename(name: &str) -> String {
    let mut stem: String = name
        .chars()
        .take(55)
        .map(|c| {
            if c.is_control() || r#"<>:"/\|?*"#.contains(c) {
                '_'
            } else {
                c
            }
        })
        .collect();
    stem = stem.trim_matches([' ', '.']).to_owned();
    let base = stem.split('.').next().unwrap_or("").trim().to_uppercase();
    if matches!(base.as_str(), "" | "CON" | "PRN" | "AUX" | "NUL")
        || ["COM", "LPT"].iter().any(|p| {
            base.strip_prefix(p)
                .is_some_and(|s| s.len() == 1 && s.as_bytes()[0].is_ascii_digit())
        })
    {
        stem.insert(0, '_');
    }
    stem
}

pub fn save(root: &Path, doc: Document, source: Option<Source>) -> Result<String, String> {
    static WRITER: Mutex<()> = Mutex::new(());
    let xml = encode(&doc)?;
    roxmltree::Document::parse(&xml).map_err(|_| INVALID)?;
    zwo::parse(&xml)?;
    let _lock = WRITER.lock().map_err(|_| "Cannot save workout.")?;
    let dir = library::inside_root(root, FOLDER)?;
    if let Err(e) = fs::create_dir(&dir) {
        if e.kind() != std::io::ErrorKind::AlreadyExists {
            return Err(e.to_string());
        }
    }
    if !dir.symlink_metadata().is_ok_and(|m| m.is_dir())
        || dir.canonicalize().ok().as_deref().and_then(Path::parent)
            != Some(root.canonicalize().map_err(|e| e.to_string())?.as_path())
    {
        return Err("Choose a local My Workouts folder without links.".into());
    }
    let tmp = dir.join(format!(".{}.tmp", uuid::Uuid::new_v4()));
    let mut f = fs::File::create_new(&tmp).map_err(|e| e.to_string())?;
    let publish = || -> Result<String, String> {
        f.write_all(xml.as_bytes())
            .and_then(|_| f.sync_all())
            .map_err(|e| e.to_string())?;
        drop(f);
        if let Some(old) = source {
            let leaf = old.file.strip_prefix("My Workouts/").ok_or(CHANGED)?;
            if leaf.contains(['/', '\\', ':']) || !leaf.ends_with(".zwo") {
                return Err(CHANGED.into());
            }
            let path = library::inside_root(root, &old.file)?;
            if !path.symlink_metadata().is_ok_and(|m| m.is_file()) {
                return Err(CHANGED.into());
            }
            let current = library::read_workout(&path).map_err(|_| CHANGED)?;
            if revision(&current) != old.revision || editor(&old.file, &current).is_none() {
                return Err(CHANGED.into());
            }
            fs::rename(&tmp, path).map_err(|e| e.to_string())?;
            return Ok(old.file);
        }
        // Publish without replacing a file another process created while we were writing.
        let stem = filename(&doc.name);
        for n in 1.. {
            let leaf = if n == 1 {
                format!("{stem}.zwo")
            } else {
                format!("{stem} ({n}).zwo")
            };
            match fs::hard_link(&tmp, dir.join(&leaf)) {
                Ok(()) => return Ok(format!("{FOLDER}/{leaf}")),
                Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
                Err(e) => return Err(e.to_string()),
            }
        }
        unreachable!()
    };
    let result = publish();
    let _ = fs::remove_file(tmp);
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn sample() -> Document {
        serde_json::from_value(json!({"name":"A -- <B> & C", "blocks":[{"repeat":2,"steps":[
            {"type":"warmup","p0":0.5,"p1":0.9,"duration":60,"cadence":90,"texts":[{"t":5,"msg":"A--B \"<&>"}]},
            {"type":"freeride","duration":30,"texts":[]}
        ]}]}))
        .unwrap()
    }

    #[test]
    fn roundtrip_copy_and_conflict() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        fs::create_dir(&root).unwrap();
        let file = save(&root, sample(), None).unwrap();
        assert_ne!(file, save(&root, sample(), None).unwrap());
        let w = library::load(&root, &file).unwrap();
        assert_eq!(w.workout.duration, 180);
        assert_eq!(w.workout.segments[2].texts[0].msg, "A--B \"<&>");
        let edit = w.editor.unwrap();
        assert_eq!(edit.document.blocks[0].repeat, 2);
        let mut d = edit.document;
        d.name = "Updated".into();
        assert_eq!(save(&root, d, Some(edit.source)).unwrap(), file);
        let old = library::load(&root, &file).unwrap().editor.unwrap();
        let path = root.join(&file);
        let modified = fs::read_to_string(&path)
            .unwrap()
            .replace("Duration=\"60", "Duration=\"61");
        fs::write(&path, &modified).unwrap();
        assert!(library::load(&root, &file).unwrap().editor.is_none());
        assert_eq!(save(&root, sample(), Some(old.source)).unwrap_err(), CHANGED);
        assert_eq!(fs::read_to_string(&path).unwrap(), modified);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn reject_invalid_steps_and_paths() {
        let mut doc = sample();
        doc.blocks[0].steps[0].duration = 5;
        assert!(encode(&doc).is_err());
        doc.blocks[0].steps[0].duration = 86400;
        assert!(encode(&doc).is_err());
        assert!(!filename("../escape:\\bad").contains(['/', '\\', ':']));
        assert_eq!(filename("CON"), "_CON");
    }

    #[test]
    fn only_a_current_builder_file_can_be_replaced() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        fs::create_dir(&root).unwrap();
        let file = save(&root, sample(), None).unwrap();
        let mut source = library::load(&root, &file).unwrap().editor.unwrap().source;
        let xml = fs::read_to_string(root.join(&file)).unwrap();
        fs::write(root.join("original.zwo"), &xml).unwrap();
        source.file = "My Workouts/../original.zwo".into();
        assert_eq!(save(&root, sample(), Some(source)).unwrap_err(), CHANGED);
        let source = library::load(&root, &file).unwrap().editor.unwrap().source;
        let mut changed = sample();
        changed.name = "Another rider".into();
        let updated = encode(&changed).unwrap();
        fs::write(root.join(&file), &updated).unwrap();
        assert_eq!(save(&root, sample(), Some(source)).unwrap_err(), CHANGED);
        assert_eq!(fs::read_to_string(root.join(file)).unwrap(), updated);
        fs::remove_dir_all(root).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn linked_folder_is_read_only() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        fs::create_dir(&root).unwrap();
        std::os::unix::fs::symlink(&root, root.join(FOLDER)).unwrap();
        assert!(save(&root, sample(), None).is_err());
        fs::remove_dir_all(root).unwrap();
    }
}
