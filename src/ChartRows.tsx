import { useMemo, useState } from "react";
import { ArrowUpRight, Download } from "lucide-react";
import { Grid, gridHeight, type Selection } from "./Grid";
import { grouped } from "./grid-summary";
import { columnLabel, type Doc, type GridData, type Profile } from "./core";
import type { ChartModel } from "./chart";
import { Modal } from "./ui";
import { ExportDialog } from "./ExportDialog";

type Props = {
  model: ChartModel;
  group: ChartModel["bars"][number];
  data: GridData;
  documents?: Doc[];
  name: string;
  profile: Profile;
  thousands: string[];
  stale: boolean;
  pendingFilter: boolean;
  busy: (value: boolean) => void;
  notify: (message: string) => void;
  close: () => void;
  open: (selection: Selection) => void;
};

export function ChartRows({
  model,
  group,
  data,
  documents,
  name,
  profile,
  thousands,
  stale,
  pendingFilter,
  busy,
  notify,
  close,
  open,
}: Props) {
  const [selection, select] = useState<Selection>();
  const [formats, setFormats] = useState(thousands);
  const [exporting, setExporting] = useState(false);
  const subset = useMemo(
    () => ({
      ...data,
      rows: group.indices.map((i) => data.rows[i]),
    }),
    [data, group],
  );
  const caption = group.caption + (group.suffix ? " · " + group.suffix : "");
  const oneRow =
    selection && (!selection.anchor || selection.row === selection.anchor.row);
  function jump() {
    if (oneRow)
      open({
        row: group.indices[selection.row],
        col: selection.col,
        reveal: true,
      });
  }
  return (
    <Modal wide title="그룹 원본" close={close}>
      <section
        className="group-source"
        style={
          {
            "--group-height": gridHeight(group.indices.length) + 14 + "px",
          } as React.CSSProperties
        }
      >
        <div className="group-summary">
          <span className="ell">
            {columnLabel(model.columns[model.group].name)}
          </span>
          <strong className="ell" title={group.title}>
            {caption}
          </strong>
          <span className="sep" />
          <span>{group.indices.length.toLocaleString()}행</span>
          {model.measure !== "행 수" && (
            <>
              <span className="ell">{model.measure}</span>
              <strong title={group.total} className="ell">
                {grouped(group.total)}
              </strong>
            </>
          )}
        </div>
        <div className="result-body">
          <Grid
            data={subset}
            engine={profile.engine}
            start={0}
            sort=""
            desc={false}
            selection={selection}
            select={select}
            thousands={formats}
            toggleThousands={(n) =>
              setFormats((prev) =>
                prev.includes(n)
                  ? prev.filter((col) => n !== col)
                  : [...prev, n],
              )
            }
            inspect={jump}
            notify={notify}
          />
        </div>
      </section>
      <footer>
        <button className="plain" onClick={() => setExporting(true)}>
          <Download size={14} />
          내보내기
        </button>
        <span className="spacer" />
        <button onClick={jump} disabled={!oneRow}>
          <ArrowUpRight size={14} />
          표에서 보기
        </button>
      </footer>
      {exporting && (
        <ExportDialog
          engine={profile.engine}
          pendingFilter={pendingFilter}
          name={name + "-group"}
          id={profile.id}
          groupName={caption}
          data={subset}
          documents={documents && group.indices.map((i) => documents[i])}
          selection={selection}
          stale={stale}
          close={() => setExporting(false)}
          busy={busy}
          notify={notify}
        />
      )}
    </Modal>
  );
}
