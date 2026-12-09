/** 分隔线。仅用于分区，不承担装饰（design-spec §1.2）。 */
export default function Divider({ vertical = false }: { vertical?: boolean }) {
  return <hr className={`sj-divider${vertical ? " sj-divider--v" : ""}`} aria-hidden />;
}
