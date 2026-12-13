/**
 * [INPUT]: 保存字幕校准和轨道选择。SubCast 共用连接以 INSERT OR REPLACE 写入字幕。blobs 存放派生内容。
 * [OUTPUT]: 每集保留一个持久快照。用一次事务交换当前版和上一版。
 * [POS]: 仅在 Sip 连接上安装触发器。覆盖本机、云端、共享和本地文件转写。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
use anyhow::{Context, Result, ensure};
use rusqlite::{Connection, OptionalExtension};
use subcast_core::{db, model::Transcript};

// 识别失败和停止时没有写入，不挤掉已有备份。聊天、个人笔记和进度始终属于单集。
const KINDS: &str = "('zh','zh-engine','summary','summary-from','summary-lang','summary-model','article','deep-read','qiaomu-deep','asr-meta','ai-quotes','ai-chapters','audio-ref','tmap','tmap-video','sip-offset','track-picked')";

pub fn install(conn: &Connection) -> Result<()> {
    conn.execute_batch(&format!(
        r#"
        CREATE TABLE IF NOT EXISTS sip_previous_transcript(
            episode_id TEXT PRIMARY KEY, token TEXT NOT NULL, source TEXT NOT NULL,
            language TEXT NOT NULL, segments TEXT NOT NULL, extras TEXT NOT NULL);
        CREATE TEMP TRIGGER IF NOT EXISTS sip_capture_previous BEFORE INSERT ON main.transcripts
        WHEN EXISTS(SELECT 1 FROM transcripts WHERE episode_id=NEW.episode_id)
        BEGIN
            INSERT OR REPLACE INTO sip_previous_transcript
            SELECT episode_id,lower(hex(randomblob(16))),source,language,segments,
              (SELECT json_group_object(kind,data) FROM blobs
               WHERE episode_id=NEW.episode_id AND kind IN {KINDS})
            FROM transcripts WHERE episode_id=NEW.episode_id;
        END;
        CREATE TEMP TRIGGER IF NOT EXISTS sip_remove_previous AFTER DELETE ON main.episodes
        BEGIN
            DELETE FROM sip_previous_transcript WHERE episode_id=OLD.id;
        END;
    "#
    ))?;
    Ok(())
}

pub fn token(conn: &Connection, id: &str) -> Result<Option<String>> {
    Ok(conn
        .query_row(
            "SELECT token FROM sip_previous_transcript WHERE episode_id=?1",
            [id],
            |r| r.get(0),
        )
        .optional()?)
}

pub fn swap(conn: &mut Connection, id: &str, expected: &str) -> Result<()> {
    let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    let (source,language,raw,extras):(String,String,String,String)=tx.query_row(
        "SELECT source,language,segments,extras FROM sip_previous_transcript WHERE episode_id=?1 AND token=?2",
        [id,expected],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?))
    ).optional()?.context("字幕版本已变化，请重新打开节目")?;
    let old = Transcript {
        episode_id: id.to_owned(),
        source,
        language,
        segments: serde_json::from_str(&raw)?,
    };
    ensure!(
        !old.segments.is_empty() && db::get_transcript(&tx, id)?.is_some(),
        "没有可恢复的字幕"
    );
    // 写入同时把当前版本换入快照。使用核心清理规则，保留本集的对话与笔记。
    db::save_transcript(&tx, &old)?;
    tx.execute(
        &format!(
            "INSERT OR REPLACE INTO blobs(episode_id,kind,data)
        SELECT ?1,key,value FROM json_each(?2) WHERE key IN {KINDS}"
        ),
        [id, &extras],
    )?;
    tx.commit()?;
    Ok(())
}

#[test]
fn swap_round_trip_and_rollback() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let path = dir.path().join("episodes.sqlite");
    let c = db::open(&path)?;
    c.execute(
        "INSERT INTO episodes(id,show_id,guid,title) VALUES('ep','show','guid','节目')",
        [],
    )?;
    install(&c)?;
    let save = |c: &Connection, s: &str| {
        db::save_transcript(
            c,
            &Transcript {
                episode_id: "ep".into(),
                source: s.into(),
                language: "zh".into(),
                segments: serde_json::from_str(r#"[{"text":"句子","start":0,"end":2}]"#).unwrap(),
            },
        )
    };
    save(&c, "qwen")?;
    assert_eq!(token(&c, "ep")?, None);
    for k in [
        "zh",
        "zh-engine",
        "summary",
        "article",
        "qiaomu-deep",
        "asr-meta",
        "chat",
        "notes-full",
    ] {
        db::set_blob(&c, "ep", k, k)?;
    }
    save(&c, "cohere")?;
    db::set_blob(&c, "ep", "zh", "新版")?;
    drop(c);
    let mut c = db::open(&path)?;
    install(&c)?;
    let v = token(&c, "ep")?.unwrap();
    assert!(swap(&mut c, "other", &v).is_err());
    c.execute_batch("CREATE TEMP TRIGGER fail BEFORE INSERT ON blobs WHEN NEW.kind='article' BEGIN SELECT RAISE(ABORT,'fail'); END;")?;
    assert!(swap(&mut c, "ep", &v).is_err());
    assert_eq!(db::get_transcript(&c, "ep")?.unwrap().source, "cohere");
    assert_eq!(db::get_blob(&c, "ep", "zh")?.unwrap(), "新版");
    c.execute_batch("DROP TRIGGER fail")?;
    swap(&mut c, "ep", &v)?;
    assert!(swap(&mut c, "ep", &v).is_err());
    assert_eq!(db::get_transcript(&c, "ep")?.unwrap().source, "qwen");
    for k in [
        "zh",
        "zh-engine",
        "summary",
        "article",
        "qiaomu-deep",
        "asr-meta",
        "chat",
        "notes-full",
    ] {
        assert_eq!(db::get_blob(&c, "ep", k)?.unwrap(), k);
    }
    let v = token(&c, "ep")?.unwrap();
    swap(&mut c, "ep", &v)?;
    assert_eq!(db::get_transcript(&c, "ep")?.unwrap().source, "cohere");
    assert_eq!(db::get_blob(&c, "ep", "zh")?.unwrap(), "新版");
    assert_eq!(db::get_blob(&c, "ep", "article")?, None);
    c.execute("DELETE FROM episodes WHERE id='ep'", [])?;
    assert_eq!(token(&c, "ep")?, None);
    Ok(())
}
