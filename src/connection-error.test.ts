import { expect, it } from "vitest";
import { connectionIssue, sameIssue, serverMessage } from "./connection-error";

it("keeps the original SQLSTATE and removes only exact MySQL repeats", () => {
  const raw =
    "ERROR 1045 (28000): Access denied for user 'demo'@'localhost' (using password: YES)";
  const prefix = "Server error: `" + raw + "': ";
  expect(serverMessage(prefix + raw)).toBe(raw);
  expect(serverMessage(prefix + raw + " (retry)")).toBe(
    prefix + raw + " (retry)",
  );
  expect(connectionIssue(raw)).toMatchObject({
    code: "1045",
    title: "인증 실패",
  });
  expect(sameIssue(connectionIssue(prefix + raw), connectionIssue(raw))).toBe(
    true,
  );
  expect(
    sameIssue(
      connectionIssue(raw),
      connectionIssue("ERROR 1044 (42000): Access denied"),
    ),
  ).toBe(false);
});
it("distinguishes login failures from database-specific errors", () => {
  for (const message of [
    "WRONGPASS invalid username-password pair",
    "Login failed for user 'demo'",
    "Authentication failed.",
  ]) {
    expect(connectionIssue(message).title).toBe("인증 실패");
  }
  const refused = connectionIssue("Connection refused (os error 61)");
  expect(
    sameIssue(refused, connectionIssue("actively refused (os error 10061)")),
  ).toBe(true);
  const denied = connectionIssue("permission denied for database A");
  expect(
    sameIssue(denied, connectionIssue("permission denied for database B")),
  ).toBe(false);
  expect(connectionIssue("NOAUTH Authentication required.").title).toBe(
    "인증 실패",
  );
  expect(connectionIssue("unknown future diagnostic").message).toBe(
    "unknown future diagnostic",
  );
});
