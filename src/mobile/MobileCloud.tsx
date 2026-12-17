import { useEffect, useState } from "react";
import { Button, Dialog, Icon, TextInput, Toggle, useToast } from "../components";
import {
  backupTestConnection,
  cloudBackup,
  cloudDelete,
  cloudFetch,
  cloudFullRestore,
  cloudList,
  getBackupConfig,
  getBackupPasswordStatus,
  restoreBackup,
  saveBackupConfig,
  saveBackupPassword,
  setBackupAuth,
} from "../ipc/client";
import type { BackupConfigDTO, RemoteSnapshotDTO } from "../ipc/types";
import "./mobile-cloud.css";

function fmtSize(n: number): string {
  if (n >= 1048576) return `${(n / 1048576).toFixed(1)} MB`;
  if (n >= 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${n} B`;
}
function fmtDate(ms: number): string {
  if (!ms) return "未知时间";
  const d = new Date(ms);
  const p = (x: number) => String(x).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

type Conn = "idle" | "ok" | "fail";

/** 移动端邮箱云存储：填邮箱 + 授权码即可备份/恢复（QQ 邮箱 IMAP，rustls）。 */
export default function MobileCloud() {
  const toast = useToast();
  const [cfg, setCfg] = useState<BackupConfigDTO | null>(null);
  const [hasAuth, setHasAuth] = useState(false);
  const [auth, setAuth] = useState("");
  const [pw, setPw] = useState("");
  const [hasStoredPw, setHasStoredPw] = useState(false);
  const [snaps, setSnaps] = useState<RemoteSnapshotDTO[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [conn, setConn] = useState<Conn>("idle");
  const [confirmDel, setConfirmDel] = useState<RemoteSnapshotDTO | null>(null);
  const [confirmFull, setConfirmFull] = useState(false);
  const [confirmFullRestore, setConfirmFullRestore] = useState<RemoteSnapshotDTO | null>(null);

  useEffect(() => {
    getBackupConfig()
      .then((v) => {
        setCfg(v.config);
        setHasAuth(v.hasAuthCode);
      })
      .catch(() => toast("读取云备份配置失败", "error"));
    getBackupPasswordStatus()
      .then(setHasStoredPw)
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!cfg) return <p className="sj-mc-loading">正在加载云备份配置…</p>;

  // 编辑配置后需重新测试连接
  const patch = (p: Partial<BackupConfigDTO>) => {
    setCfg({ ...cfg, ...p });
    setConn("idle");
  };
  const connected = conn === "ok";

  const save = async () => {
    setBusy("save");
    try {
      const next: BackupConfigDTO = { ...cfg };
      if (next.enabled && next.provider === "local") next.provider = "imap";
      await saveBackupConfig(next);
      if (auth.trim()) {
        await setBackupAuth(auth.trim());
        setHasAuth(true);
        setAuth("");
      }
      if (pw) {
        await saveBackupPassword(pw);
        setHasStoredPw(true);
      }
      setCfg(next);
      setConn("idle");
      toast("已保存云备份设置", "success");
    } catch (e) {
      toast(`保存失败：${(e as Error).message ?? e}`, "error");
    } finally {
      setBusy(null);
    }
  };

  const test = async () => {
    setBusy("test");
    try {
      await backupTestConnection();
      setConn("ok");
      toast("连接成功，IMAP 可用", "success");
    } catch (e) {
      setConn("fail");
      toast(`连接失败：${(e as Error).message ?? e}`, "error");
    } finally {
      setBusy(null);
    }
  };

  const backup = async (full = false) => {
    if (!connected) return;
    setBusy(full ? "full" : "backup");
    try {
      const r = await cloudBackup(pw, cfg.encrypt, full);
      toast(
        r
          ? full
            ? `已全量重传 ${r.uploaded} 个数据块`
            : `已上传 ${r.uploaded} 个数据块（跳过 ${r.skipped}）`
          : "云备份完成",
        "success",
      );
      const list = await cloudList().catch(() => snaps);
      setSnaps(list);
    } catch (e) {
      toast(`云备份失败：${(e as Error).message ?? e}`, "error");
    } finally {
      setBusy(null);
    }
  };

  const refresh = async () => {
    if (!connected) return;
    setBusy("list");
    try {
      setSnaps(await cloudList());
    } catch (e) {
      toast(`读取云备份列表失败：${(e as Error).message ?? e}`, "error");
    } finally {
      setBusy(null);
    }
  };

  const restore = async (s: RemoteSnapshotDTO) => {
    if (!pw && !hasStoredPw) return toast("请先设置备份口令", "error");
    setBusy(s.snapshotId);
    try {
      const b = await cloudFetch(s.snapshotId);
      const r = await restoreBackup(b.path, pw, "conflict");
      toast(`已读取更新 ${r.entriesImported} 篇`, "success");
    } catch (e) {
      toast(`读取失败：${(e as Error).message ?? e}`, "error");
    } finally {
      setBusy(null);
    }
  };

  const fullRestore = async (s: RemoteSnapshotDTO) => {
    if (!pw && !hasStoredPw) return toast("请先设置备份口令", "error");
    setBusy("fullrestore");
    try {
      const r = await cloudFullRestore(s.snapshotId, pw);
      toast(`已全量还原 ${r.entriesImported} 篇`, "success");
    } catch (e) {
      toast(`全量还原失败：${(e as Error).message ?? e}`, "error");
    } finally {
      setBusy(null);
    }
  };

  const del = async (s: RemoteSnapshotDTO) => {
    setBusy(s.snapshotId);
    try {
      await cloudDelete(s.snapshotId);
      toast("已删除该云端快照", "success");
      setSnaps(await cloudList());
    } catch (e) {
      toast(`删除失败：${(e as Error).message ?? e}`, "error");
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="sj-m-cloud">
      <div className="sj-m-group">
        <div className="sj-m-row">
          <div className="sj-m-row__main">
            <span className="sj-m-row-label">启用云端备份</span>
          </div>
          <div className="sj-m-row__ctrl">
            <Toggle
              checked={cfg.enabled}
              onChange={(v) => patch({ enabled: v })}
              label="启用云端备份"
            />
          </div>
        </div>
        <div className="sj-m-row">
          <div className="sj-m-row__main">
            <TextInput
              value={cfg.email}
              onChange={(e) => patch({ email: e.currentTarget.value })}
              placeholder="QQ 邮箱地址"
              inputMode="email"
              aria-label="邮箱地址"
            />
          </div>
        </div>
        <div className="sj-m-row">
          <div className="sj-m-row__main">
            <TextInput
              type="password"
              value={auth}
              onChange={(e) => setAuth(e.currentTarget.value)}
              placeholder={hasAuth ? "已保存授权码（留空则不修改）" : "IMAP/SMTP 授权码"}
              aria-label="邮箱授权码"
            />
          </div>
        </div>
        <div className="sj-m-row">
          <div className="sj-m-row__main">
            <TextInput
              type="password"
              value={pw}
              onChange={(e) => setPw(e.currentTarget.value)}
              placeholder={
                hasStoredPw ? "已保存备份口令（留空则使用已存）" : "备份口令（加密用，恢复需一致）"
              }
              aria-label="备份口令"
            />
          </div>
        </div>
      </div>

      <div className="sj-mc-actions">
        <div className="sj-mc-actions-row sj-mc-actions-row--save">
          <Button variant="primary" disabled={!!busy} onClick={() => void save()}>
            保存设置
          </Button>
          <Button
            variant="secondary"
            disabled={!!busy}
            onClick={() => void test()}
            className="sj-mc-test"
          >
            {conn === "ok" ? (
              <Icon name="check" size={16} className="sj-mc-ok" />
            ) : conn === "fail" ? (
              <Icon name="x" size={16} className="sj-mc-fail" />
            ) : null}
            测试连接
          </Button>
        </div>
      </div>

      <div className="sj-m-section">
        <div className="sj-m-section__title">云端备份操作</div>
        <div className="sj-mc-actions-row sj-mc-actions-row--ops">
          <Button variant="secondary" disabled={!!busy || !connected} onClick={() => void backup()}>
            立即备份
          </Button>
          <Button
            variant="secondary"
            disabled={!!busy || !connected}
            onClick={() => setConfirmFull(true)}
          >
            全量上传
          </Button>
          <Button variant="ghost" disabled={!!busy || !connected} onClick={() => void refresh()}>
            读取云端备份列表
          </Button>
        </div>
        {!connected && (
          <p className="sj-mc-connhint">请先「保存设置」并「测试连接」成功后再操作云备份。</p>
        )}
      </div>

      <div className="sj-m-section">
        <div className="sj-m-section__title">云端快照</div>
        <div className="sj-m-group">
          {snaps.length === 0 && (
            <p className="sj-mc-empty">
              {connected ? "还没有云端快照，点「立即备份」上传" : "连接成功后可读取/上传云端快照"}
            </p>
          )}
          {snaps.map((s) => (
            <div key={s.snapshotId} className="sj-mc-snap">
              <div className="sj-mc-snap-main">
                <span className="sj-mc-snap-date">{fmtDate(s.dateMs)}</span>
                <span className="sj-mc-snap-meta">
                  {fmtSize(s.bundleLen)} · {s.have}/{s.total} 块{s.complete ? "" : "（不完整）"}
                </span>
              </div>
              <div className="sj-mc-snap-acts">
                <Button
                  variant="secondary"
                  disabled={!!busy || !connected || !s.complete}
                  onClick={() => void restore(s)}
                >
                  读取更新
                </Button>
                <Button
                  variant="primary"
                  disabled={!!busy || !connected || !s.complete}
                  onClick={() => setConfirmFullRestore(s)}
                >
                  全量备份
                </Button>
                <Button
                  variant="ghost"
                  className="sj-mc-snap-del"
                  disabled={!!busy || !connected}
                  onClick={() => setConfirmDel(s)}
                >
                  删除
                </Button>
              </div>
            </div>
          ))}
        </div>
      </div>

      <Dialog
        open={confirmDel !== null}
        onClose={() => setConfirmDel(null)}
        title="删除该云端快照？"
        description={
          confirmDel
            ? `将永久删除 ${fmtDate(confirmDel.dateMs)} 的云端备份（${fmtSize(confirmDel.bundleLen)}），不可恢复。`
            : ""
        }
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirmDel(null)}>
              取消
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                const s = confirmDel;
                setConfirmDel(null);
                if (s) void del(s);
              }}
            >
              删除
            </Button>
          </>
        }
      />

      <Dialog
        open={confirmFull}
        onClose={() => setConfirmFull(false)}
        title="全量上传？"
        description="将先清空当前云端备份（删除远端全部快照与数据块），再把本地完整数据重新上传一遍（含所有媒体）。耗时可能较长，请保持应用在前台。"
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirmFull(false)}>
              取消
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                setConfirmFull(false);
                void backup(true);
              }}
            >
              全量上传
            </Button>
          </>
        }
      />

      <Dialog
        open={confirmFullRestore !== null}
        onClose={() => setConfirmFullRestore(null)}
        title="全量备份（读取云端覆盖本地）？"
        description={
          confirmFullRestore
            ? `将删除本机全部日记数据，改为完全使用 ${fmtDate(confirmFullRestore.dateMs)} 的云端备份。此操作不可撤销，请确认已在别处保存重要数据。`
            : ""
        }
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirmFullRestore(null)}>
              取消
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                const s = confirmFullRestore;
                setConfirmFullRestore(null);
                if (s) void fullRestore(s);
              }}
            >
              全量还原
            </Button>
          </>
        }
      />

      {busy && (
        <div className="sj-mc-overlay" role="status" aria-live="polite">
          <div className="sj-mc-overlay-box">
            <span className="sj-mc-spin" />
            <span>
              {busy === "backup"
                ? "正在上传云端…"
                : busy === "full"
                  ? "正在清空并全量上传，请稍候…"
                  : busy === "fullrestore"
                    ? "正在清空本地并全量还原，请稍候…"
                    : busy === "list"
                      ? "正在读取云端列表…"
                      : busy === "save" || busy === "test"
                        ? "处理中…"
                        : "正在读取云端更新，请稍候…"}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
