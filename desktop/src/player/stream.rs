//! A track's bytes as a seekable reader for the decoder. The whole file is
//! fetched in the background into memory (a song is a few MB); reads past
//! what has arrived wait for it. A seek far ahead of the download starts a
//! range request from there instead of waiting for the bytes in between.

use crate::api::Api;
use std::io::{self, Read, Seek, SeekFrom};
use std::sync::{Arc, Condvar, Mutex};
use std::time::Duration;

/// Further than this past the download, a seek opens a new range request.
const JUMP: u64 = 512 * 1024;

#[derive(Default)]
struct State {
    /// Bytes from `base` on.
    data: Vec<u8>,
    base: u64,
    len: Option<u64>,
    done: bool,
    error: Option<String>,
    cancelled: bool,
    /// Bumped by each new range request, so a superseded one stops.
    epoch: u64,
}

struct Shared {
    state: Mutex<State>,
    cv: Condvar,
    api: Api,
    url: String,
}

pub struct HttpStream {
    shared: Arc<Shared>,
    pos: u64,
}

pub struct Opened {
    pub stream: HttpStream,
    pub len: Option<u64>,
    pub mime: String,
}

impl Drop for HttpStream {
    fn drop(&mut self) {
        let mut s = self.shared.state.lock().unwrap();
        s.cancelled = true;
        self.shared.cv.notify_all();
    }
}

async fn fetch(shared: Arc<Shared>, from: u64, epoch: u64, first: Option<reqwest::Response>) -> Result<(), String> {
    let mut res = match first {
        Some(r) => r,
        None => {
            let req = shared.api.http.get(&shared.url).header("Range", format!("bytes={from}-"));
            let r = req.send().await.map_err(|e| e.to_string())?;
            if !r.status().is_success() {
                return Err(format!("HTTP {}", r.status().as_u16()));
            }
            r
        }
    };
    loop {
        let chunk = tokio::time::timeout(Duration::from_secs(30), res.chunk()).await.map_err(|_| "timeout".to_string())?;
        let chunk = chunk.map_err(|e| e.to_string())?;
        let mut s = shared.state.lock().unwrap();
        if s.cancelled || s.epoch != epoch {
            return Ok(());
        }
        match chunk {
            Some(bytes) => s.data.extend_from_slice(&bytes),
            None => {
                s.done = true;
                shared.cv.notify_all();
                return Ok(());
            }
        }
        shared.cv.notify_all();
    }
}

fn spawn(shared: Arc<Shared>, from: u64, epoch: u64, first: Option<reqwest::Response>) {
    crate::rt().spawn(async move {
        if let Err(e) = fetch(shared.clone(), from, epoch, first).await {
            let mut s = shared.state.lock().unwrap();
            if s.epoch == epoch {
                s.error = Some(e);
                shared.cv.notify_all();
            }
        }
    });
}

/// Starts the download; returns once the server has answered.
pub async fn open(api: Api, url: String) -> Result<Opened, String> {
    let res = api.http.get(&url).send().await.map_err(|e| e.to_string())?;
    let status = res.status();
    if !status.is_success() {
        return Err(format!("HTTP {}", status.as_u16()));
    }
    let len = res.content_length();
    let mime = res
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_string();
    let shared = Arc::new(Shared {
        state: Mutex::new(State { len, ..Default::default() }),
        cv: Condvar::new(),
        api,
        url,
    });
    spawn(shared.clone(), 0, 0, Some(res));
    Ok(Opened { stream: HttpStream { shared, pos: 0 }, len, mime })
}

impl Read for HttpStream {
    fn read(&mut self, out: &mut [u8]) -> io::Result<usize> {
        let mut s = self.shared.state.lock().unwrap();
        loop {
            if let Some(len) = s.len {
                if self.pos >= len {
                    return Ok(0);
                }
            }
            if s.cancelled {
                return Err(io::Error::new(io::ErrorKind::Interrupted, "cancelled"));
            }
            let end = s.base + s.data.len() as u64;
            if self.pos >= s.base && self.pos < end {
                let at = (self.pos - s.base) as usize;
                let n = out.len().min(s.data.len() - at);
                out[..n].copy_from_slice(&s.data[at..at + n]);
                self.pos += n as u64;
                return Ok(n);
            }
            if self.pos < s.base || self.pos > end + JUMP {
                // Outside what this download will cover soon: restart from here.
                s.epoch += 1;
                s.base = self.pos;
                s.data.clear();
                s.done = false;
                s.error = None;
                let epoch = s.epoch;
                spawn(self.shared.clone(), self.pos, epoch, None);
                continue;
            }
            if s.done {
                return Ok(0);
            }
            if let Some(e) = &s.error {
                return Err(io::Error::other(e.clone()));
            }
            s = self.shared.cv.wait_timeout(s, Duration::from_secs(1)).unwrap().0;
        }
    }
}

impl Seek for HttpStream {
    fn seek(&mut self, to: SeekFrom) -> io::Result<u64> {
        let len = self.shared.state.lock().unwrap().len;
        let next = match to {
            SeekFrom::Start(n) => n as i64,
            SeekFrom::Current(d) => self.pos as i64 + d,
            SeekFrom::End(d) => match len {
                Some(l) => l as i64 + d,
                None => return Err(io::Error::new(io::ErrorKind::Unsupported, "length unknown")),
            },
        };
        if next < 0 {
            return Err(io::Error::new(io::ErrorKind::InvalidInput, "before start"));
        }
        self.pos = next as u64;
        Ok(self.pos)
    }
}
