import { AlertCircle, ChevronDown } from "lucide-react";
import { diagnostic } from "./query-error";
import { ErrorBox } from "./ui";
import "./query-error.css";

export function QueryError({ error }: { error: string }) {
  const { summary, line, identifier } = diagnostic(error);
  if (summary === error) return <ErrorBox error={error} />;
  const token =
    identifier && summary.endsWith(" · " + identifier) ? identifier : undefined;
  return (
    <div role="alert" className="error query-error">
      <AlertCircle size={16} />
      <details key={error}>
        <summary>
          <span>
            {token ? (
              <>
                {summary.slice(0, -token.length)}
                <code>{token}</code>
              </>
            ) : (
              summary
            )}
            {line && " · 실행문 " + line + "행"}
          </span>
          <span className="error-toggle">
            원문 <ChevronDown size={13} />
          </span>
        </summary>
        <div>{error}</div>
      </details>
    </div>
  );
}
