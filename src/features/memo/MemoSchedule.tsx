import { useEffect, useMemo, useState } from "react";
import { Button, Dialog, Toggle } from "../../components";
import type { MemoDTO } from "../../ipc/types";
import { FREQ_LABELS, fmtDateOnly, fmtDue, isRepeating, nextOccurrence, type Freq } from "./memoTime";
import "./memo.css";

const WD = ["日", "一", "二", "三", "四", "五", "六"]; // getDay(): 0=周日
const FREQS: Freq[] = ["none", "once", "daily", "workday", "weekend", "custom", "monthly"];

export interface ScheduleValue {
  freq: Freq;
  fdays: string | null;
  fmdates: string | null;
  ftime: number | null;
  remind: boolean;
  deadline: number | null;
}

function toLocalInputValue(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** 频次 + 提醒时间（仅记录，不触发系统通知）。界面参照原项目图4/图5，风格贴合日记。 */
export default function MemoSchedule({
  memo,
  open,
  onClose,
  onApply,
}: {
  memo: MemoDTO;
  open: boolean;
  onClose: () => void;
  onApply: (v: ScheduleValue) => void;
}) {
  const [freq, setFreq] = useState<Freq>(memo.freq);
  const [fdays, setFdays] = useState<number[]>(parseCsv(memo.fdays));
  const [fmdates, setFmdates] = useState<string>(memo.fmdates ?? "");
  const [time, setTime] = useState<string>(minsToHHMM(memo.ftime ?? defaultMins(memo)));
  const [onceAt, setOnceAt] = useState<string>(toLocalInputValue(memo.deadline ?? Date.now()));
  const [remind, setRemind] = useState<boolean>(memo.remind !== false);

  useEffect(() => {
    if (!open) return;
    setFreq(memo.freq);
    setFdays(parseCsv(memo.fdays));
    setFmdates(memo.fmdates ?? "");
    setTime(minsToHHMM(memo.ftime ?? defaultMins(memo)));
    setOnceAt(toLocalInputValue(memo.deadline ?? Date.now()));
    setRemind(memo.remind !== false);
  }, [open, memo]);

  const preview = useMemo(() => {
    const temp: MemoDTO = {
      ...memo,
      freq,
      fdays: freq === "custom" ? fdays.join(",") : null,
      fmdates: freq === "monthly" ? fmdates : null,
      ftime: hhmmToMins(time),
      remind,
    };
    if (isRepeating(freq)) {
      const nx = nextOccurrence(temp, Date.now());
      if (!nx) return "暂无匹配的发生日";
      return `下次发生：${remind ? fmtDue(nx) : fmtDateOnly(nx)}`;
    }
    if (freq === "once") {
      const dl = new Date(onceAt).getTime();
      if (Number.isNaN(dl)) return remind ? "请选择截止时间" : "请选择截止日期";
      return `截止：${remind ? fmtDue(dl) : fmtDateOnly(dl)}`;
    }
    return "不设提醒";
  }, [memo, freq, fdays, fmdates, time, onceAt, remind]);

  const apply = () => {
    let deadline: number | null = null;
    let ftime: number | null = null;
    if (freq === "once") {
      const dl = new Date(onceAt).getTime();
      deadline = Number.isNaN(dl) ? null : dl;
      ftime = deadline != null ? new Date(deadline).getHours() * 60 + new Date(deadline).getMinutes() : null;
    } else if (isRepeating(freq)) {
      ftime = hhmmToMins(time);
      deadline = null;
    }
    onApply({
      freq,
      fdays: freq === "custom" ? (fdays.length ? fdays.join(",") : "1") : null,
      fmdates: freq === "monthly" ? (fmdates.trim() || "1") : null,
      ftime,
      remind,
      deadline,
    });
    onClose();
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="任务安排与提醒"
      description="记录提醒时间与频次（用于计算下次发生与逾期），本机不会弹出系统通知；关闭提醒后仅按日期记录，不显示逾期。"
      footer={
        <>
          <Button onClick={onClose}>取消</Button>
          <Button variant="primary" onClick={apply}>
            完成
          </Button>
        </>
      }
    >
      <div className="sj-sched">
        <div className="sj-sched-label">任务安排</div>
        <div className="sj-sched-chips" role="radiogroup" aria-label="频次">
          {FREQS.map((f) => (
            <button
              key={f}
              type="button"
              role="radio"
              aria-checked={freq === f}
              className={freq === f ? "sj-sched-chip on" : "sj-sched-chip"}
              onClick={() => setFreq(f)}
            >
              {FREQ_LABELS[f]}
            </button>
          ))}
        </div>

        {freq === "custom" && (
          <div className="sj-sched-field">
            <div className="sj-sched-sub">重复日（选星期）</div>
            <div className="sj-sched-wd">
              {WD.map((w, i) => {
                const on = fdays.includes(i);
                return (
                  <button
                    key={i}
                    type="button"
                    className={on ? "sj-sched-wdb on" : "sj-sched-wdb"}
                    aria-pressed={on}
                    onClick={() => setFdays((prev) => (on ? prev.filter((x) => x !== i) : [...prev, i]))}
                  >
                    {w}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {freq === "monthly" && (
          <div className="sj-sched-field">
            <div className="sj-sched-sub">每月几号（多个用逗号分隔，如 1,15）</div>
            <input
              className="sj-sched-input"
              value={fmdates}
              onChange={(e) => setFmdates(e.target.value.replace(/[^0-9,，]/g, ""))}
              placeholder="1"
            />
          </div>
        )}

        {(isRepeating(freq) || freq === "once") && (
          <div className="sj-sched-switch">
            <div>
              <div className="sj-sched-switch-title">提醒</div>
              <div className="sj-sched-switch-desc">关闭后仅按日期记录，不显示逾期状态</div>
            </div>
            <Toggle checked={remind} onChange={setRemind} label="提醒" />
          </div>
        )}

        {(isRepeating(freq) || freq === "once") && remind && (
          <div className="sj-sched-field">
            <div className="sj-sched-sub">{freq === "once" ? "截止时间" : "提醒时间"}</div>
            {freq === "once" ? (
              <input type="datetime-local" className="sj-sched-input" value={onceAt} onChange={(e) => setOnceAt(e.target.value)} />
            ) : (
              <input type="time" className="sj-sched-input" value={time} onChange={(e) => setTime(e.target.value)} />
            )}
          </div>
        )}

        {freq === "once" && !remind && (
          <div className="sj-sched-field">
            <div className="sj-sched-sub">截止日期</div>
            <input
              type="date"
              className="sj-sched-input"
              value={onceAt.slice(0, 10)}
              onChange={(e) => setOnceAt(`${e.target.value}T${onceAt.slice(11, 16) || "00:00"}`)}
            />
          </div>
        )}

        <div className="sj-sched-preview">{preview}</div>
      </div>
    </Dialog>
  );
}

function parseCsv(s: string | null): number[] {
  return (s ?? "")
    .split(",")
    .map((x) => Number(x.trim()))
    .filter((x) => Number.isFinite(x));
}
function hhmmToMins(v: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(v);
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}
function minsToHHMM(mins: number): string {
  const h = Math.floor(mins / 60) % 24;
  const mm = mins % 60;
  return `${String(h).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
}
function defaultMins(m: MemoDTO): number {
  const d = new Date(m.deadline ?? m.updatedAt ?? m.createdAt);
  return d.getHours() * 60 + d.getMinutes();
}
