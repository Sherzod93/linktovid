//! stt — речь в текст для бота (src/transcribe.js), на tinyasr.
//!
//!   stt --vad silero_vad.onnx --lid tinylid.bin --model uz=uz.tzf:uz_latin --model ru=en-ru-uk.tzf:ru [--threads 2] < audio.f32
//!   stt --vad silero_vad.onnx --list uz.tzf   — коды языков (вариантов письма) в файле модели
//!
//! --model <язык tinylid>=<файл>[:<код в модели>] — без кода модель сама выбирает среди своих вариантов для
//! каждого куска (у uz — латиница и кириллица вперемешку), с кодом пишет только им.
//! На входе (stdin) — звук: моно, 16 кГц, f32 little-endian (так его отдаёт ffmpeg `-f f32le -ac 1 -ar 16000`).
//! Язык выбирает tinylid среди языков из --model (по речи, которую нашёл Silero VAD); одна модель — без выбора.
//! На выходе (stdout) — одна строка JSON: {"lang":"uz","text":"…","duration":12.3}.
use std::io::Read;

fn main() {
    if let Err(e) = run() {
        eprintln!("stt: {e}");
        std::process::exit(1);
    }
}

fn run() -> Result<(), String> {
    let mut vad_path = None;
    let mut lid_path = None;
    let mut models: Vec<(String, String)> = Vec::new();
    let mut list = None;
    let mut threads = 1usize;
    let mut args = std::env::args().skip(1);
    while let Some(a) = args.next() {
        let mut val = || args.next().ok_or(format!("{a}: нет значения"));
        match a.as_str() {
            "--vad" => vad_path = Some(val()?),
            "--lid" => lid_path = Some(val()?),
            "--list" => list = Some(val()?),
            "--threads" => threads = val()?.parse().map_err(|_| "--threads: число")?,
            "--model" => {
                let v = val()?;
                let (lang, path) = v.split_once('=').ok_or("--model: язык=путь")?;
                models.push((lang.to_string(), path.to_string()));
            }
            _ => return Err(format!("неизвестный параметр {a}")),
        }
    }
    let vad = read(&vad_path.ok_or("нужен --vad")?)?;
    if let Some(p) = list {
        let asr = read(&p)?;
        println!("{}", tinyasr::Models::load(tinyasr::Files { asr: &asr, vad: &vad })?.langs().join(" "));
        return Ok(());
    }
    if models.is_empty() {
        return Err("нужен хотя бы один --model".into());
    }

    let mut raw = Vec::new();
    std::io::stdin().read_to_end(&mut raw).map_err(|e| e.to_string())?;
    let audio: Vec<f32> = raw.chunks_exact(4).map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]])).collect();
    let duration = audio.len() as f32 / tinyasr::SAMPLE_RATE as f32;

    // язык: tinylid по речи (без тишины), среди языков, для которых есть модель
    let mut lang = models[0].0.clone();
    if models.len() > 1 {
        if let Some(p) = lid_path {
            let mut lid = tinyasr::lid::Model::from_bytes(&read(&p)?)?;
            lid.set_vad(&vad)?;
            lid.set_threads(threads);
            let speech = lid.speech(&audio).filter(|s| !s.is_empty()).unwrap_or_else(|| audio.clone());
            let probs = lid.predict_parallel(&speech, tinyasr::lid::Mode::Fast);
            if let Some((l, _)) = lid.top(&probs, probs.len()).into_iter().find(|(l, _)| models.iter().any(|(m, _)| m == l)) {
                lang = l.to_string();
            }
        }
    }
    let spec = &models.iter().find(|(m, _)| *m == lang).unwrap().1;
    let (path, code) = match spec.rsplit_once(':') {
        Some((p, c)) if !c.contains('/') => (p, Some(c)),
        _ => (spec.as_str(), None),
    };

    let asr = read(path)?;
    let mut m = tinyasr::Models::load(tinyasr::Files { asr: &asr, vad: &vad })?;
    m.set_threads(threads);
    // код варианта письма из --model, иначе модель выбирает сама среди своих
    let langs: Vec<&str> = code.into_iter().collect();
    let mut text = String::new();
    for words in tinyasr::Transcription::new(&m, &audio, &langs, tinyasr::DEFAULT_BEAM) {
        for w in words {
            if !text.is_empty() && !w.join {
                text.push(' ');
            }
            text.push_str(&w.text);
        }
    }
    println!("{{\"lang\":{},\"text\":{},\"duration\":{:.1}}}", json(&lang), json(&text), duration);
    Ok(())
}

fn read(path: &str) -> Result<Vec<u8>, String> {
    std::fs::read(path).map_err(|e| format!("{path}: {e}"))
}

fn json(s: &str) -> String {
    let mut o = String::from("\"");
    for c in s.chars() {
        match c {
            '"' => o.push_str("\\\""),
            '\\' => o.push_str("\\\\"),
            '\n' => o.push_str("\\n"),
            c if (c as u32) < 0x20 => o.push_str(&format!("\\u{:04x}", c as u32)),
            c => o.push(c),
        }
    }
    o.push('"');
    o
}
