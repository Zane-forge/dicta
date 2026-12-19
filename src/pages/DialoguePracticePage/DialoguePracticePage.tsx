import { useParams } from "react-router-dom";
import { FullScreenLayout } from "../../components/FullScreenLayout";
import { DialoguePracticeSession } from "../../features/dialogue/DialoguePracticeSession";

export function DialoguePracticePage() {
  const { jobId = "", partNo: partText = "" } = useParams();
  const partNo = partText === "1" || partText === "2" || partText === "3" ? Number(partText) : 0;
  return (
    <FullScreenLayout fill>
      {jobId && partNo > 0 ? <DialoguePracticeSession key={`${jobId}:${partNo}`} jobId={jobId} partNo={partNo} /> : null}
    </FullScreenLayout>
  );
}
