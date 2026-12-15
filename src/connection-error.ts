// mysql_async can include the same server message twice in its error chain.
// Strip the wrapper only when the two diagnostics are actually identical.
export function serverMessage(error: string) {
  const text = error.trim().replace(/^Error:\s*/, "");
  const wrapped =
    /^Server error: [`'](ERROR \d+ \(\w+\): .+)[`']: (ERROR \d+ \(\w+\): .+)$/is.exec(
      text,
    );
  return wrapped && wrapped[1] === wrapped[2] ? wrapped[1] : text;
}

export function connectionIssue(error: string) {
  const message = serverMessage(error);
  const code =
    /\bERROR (\d+) \(\w+\)/i.exec(message)?.[1] ??
    /^PostgreSQL (\w{5}) · /.exec(message)?.[1];
  const issue = (title: string, hint: string, shared = false) => ({
    title,
    hint,
    code,
    message,
    shared,
  });
  if (
    code === "1045" ||
    code === "28P01" ||
    code === "28000" ||
    /login failed|authentication failed|authentication error|wrongpass|noauth/i.test(
      message,
    )
  )
    return issue("인증 실패", "사용자 이름과 비밀번호를 확인하세요.", true);
  if (
    code === "1044" ||
    code === "42501" ||
    /access denied|permission denied|not authorized|noperm/i.test(message)
  )
    return issue(
      "접근 거부",
      "이 계정에 필요한 접근 권한이 있는지 확인하세요.",
    );
  if (code === "1049" || code === "3D000" || /unknown database/i.test(message))
    return issue("DB를 찾을 수 없음", "데이터베이스 이름을 확인하세요.");
  if (/unknown authentication plugin/i.test(message))
    return issue(
      "지원하지 않는 인증 방식",
      "이 계정의 인증 플러그인을 확인하세요.",
      true,
    );
  if (
    /failed to lookup address|name or service not known|getaddrinfo|nodename nor servname/i.test(
      message,
    )
  )
    return issue(
      "서버를 찾을 수 없음",
      "호스트 이름과 네트워크 연결을 확인하세요.",
      true,
    );
  if (
    /connection refused|actively refused|os error (?:61|111|10061)\b/i.test(
      message,
    )
  )
    return issue("연결 거부", "서버 실행 상태와 포트를 확인하세요.", true);
  if (/certificate|인증서/i.test(message))
    return issue(
      "인증서 오류",
      "호스트 이름과 서버 인증서의 신뢰 설정을 확인하세요.",
      true,
    );
  if (/timed? out|초과했습니다|초과되었/i.test(message))
    return issue("응답 시간 초과", "서버 상태와 네트워크 연결을 확인하세요.");
  return issue("", "");
}

export type ConnectionIssue = ReturnType<typeof connectionIssue>;

export function sameIssue(parent: ConnectionIssue, child: ConnectionIssue) {
  return (
    parent.message === child.message ||
    (parent.shared &&
      parent.title === child.title &&
      parent.code === child.code)
  );
}
