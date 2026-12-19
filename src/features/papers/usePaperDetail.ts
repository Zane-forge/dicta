import { useEffect, useState } from "react";
import { loadPaperGroupDetail, type PaperGroupDetail } from "../../lib/papers/content";

export type PaperDetailState =
  | { status: "loading" }
  | { status: "error" }
  | { status: "ready"; detail: PaperGroupDetail };

export function usePaperDetail(groupId: string | undefined): {
  state: PaperDetailState;
  retry: () => void;
} {
  const [state, setState] = useState<PaperDetailState>({ status: "loading" });
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    if (!groupId) {
      setState({ status: "error" });
      return;
    }
    let live = true;
    setState({ status: "loading" });
    void loadPaperGroupDetail(groupId)
      .then((detail) => {
        if (live) setState({ status: "ready", detail });
      })
      .catch(() => {
        if (live) setState({ status: "error" });
      });
    return () => {
      live = false;
    };
  }, [groupId, nonce]);

  return { state, retry: () => setNonce((n) => n + 1) };
}
