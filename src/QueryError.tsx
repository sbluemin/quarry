import { AlertCircle } from "lucide-react";
import { diagnostic } from "./query-error";
import { ErrorBox } from "./ui";
import "./query-error.css";

export function QueryError({ error }: { error: string }) {
  const { summary, line } = diagnostic(error);
  if (summary === error) return <ErrorBox error={error} />;
  return (
    <div role="alert" className="error query-error">
      <AlertCircle size={16} />
      <details key={error}>
        <summary>
          <span>
            {summary}
            {line && " · " + line + "행"}
          </span>
          <span className="error-toggle">원문</span>
        </summary>
        <div>{error}</div>
      </details>
    </div>
  );
}
