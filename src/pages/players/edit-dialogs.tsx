import { useRef, useState } from "react";
import { useInvalidate, useList } from "@refinedev/core";
import { Pencil } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { API_URL } from "@/providers/constants";
import { EntityAvatar } from "@/components/entity-avatar";
import { getValidToken } from "@/providers/auth";
import { http } from "@/providers/data";
import type { Player, RiotAccount } from "./list";

// GET /api/admin/riot-accounts/verify 응답 — 저장 전 계정 확인용(서버는 아무것도 저장하지 않음).
type Verification = {
  accountFound: boolean;
  summonerFound: boolean;
  gameName: string | null;
  tagLine: string | null;
  platform: string;
  summonerLevel: number | null;
  soloTier: string | null;
  soloRank: string | null;
  soloLeaguePoints: number | null;
  soloWins: number | null;
  soloLosses: number | null;
  opggUrl: string;
  message: string | null;
};

// 검증 결과 한 줄 요약. 예: "Lv.1171 · CHALLENGER I 2003LP (106승 66패)"
function summarize(v: Verification): string {
  if (!v.accountFound) return "계정 없음";
  if (!v.summonerFound) return `${v.platform} 기록 없음`;
  const level = v.summonerLevel != null ? `Lv.${v.summonerLevel}` : "";
  if (!v.soloTier) return [level, "언랭"].filter(Boolean).join(" · ");
  const record = v.soloWins != null ? ` (${v.soloWins}승 ${v.soloLosses}패)` : "";
  return `${level} · ${v.soloTier} ${v.soloRank ?? ""} ${v.soloLeaguePoints ?? 0}LP${record}`;
}

// 플랫폼 코드 → 화면 표시 지역. KR→KR, NA1→NA, EUW1→EUW
const regionLabel = (platform: string) => platform.replace(/\d+$/, "");

const REGIONS = ["KR", "NA", "EUW"];
// Radix Select 는 빈 문자열 value 를 못 쓴다 — "소속 없음" 전용 값.
const NO_TEAM = "none";

const teamLabel = (p: Player) => `${p.name}${p.currentTeamName ? ` (${p.currentTeamName})` : ""}`;

// 선수 수정 다이얼로그: 소속팀·사진·알림 계정.
// - 소속팀: PUT {currentTeamId} 또는 {clearCurrentTeam}
// - 사진: 업로드/잠금 해제는 버튼을 누른 즉시 서버에 반영(저장 버튼과 별개)
// - 알림 계정: POST solo-rank-account — 주계정 교체 + 크롤러 목록을 이 계정 하나로 정리. 검증 성공 후에만 저장.
export function PlayerEditDialog({ player }: { player: Player }) {
  const [open, setOpen] = useState(false);
  const [teamId, setTeamId] = useState("");
  // 업로드·잠금 해제 응답으로 갱신되는 사진 상태(목록 행은 invalidate 후에야 바뀜)
  const [image, setImage] = useState({ url: player.imageUrl, locked: player.imageLocked });
  const [imageBusy, setImageBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const [editingAccount, setEditingAccount] = useState(false);
  const [region, setRegion] = useState("KR");
  const [riotId, setRiotId] = useState("");
  // 검증 결과는 요청 키(riotId·region)와 함께 둔다 — 아래 verified 참고.
  const [check, setCheck] = useState<{ riotId: string; region: string; result: Verification | string } | null>(
    null
  );
  const [verifying, setVerifying] = useState(false);
  const [saving, setSaving] = useState(false);

  const invalidate = useInvalidate();
  const refreshList = () => invalidate({ resource: "players", invalidates: ["list"] });

  // 이동 대상은 LCK 팀만. size=50: LCK 팀 10±개라 1페이지로 충분.
  const { result: teams } = useList<{ id: number; name: string }>({
    resource: "teams",
    filters: [{ field: "league", operator: "eq", value: "LCK" }],
    pagination: { currentPage: 1, pageSize: 50 },
    queryOptions: { enabled: open },
  });

  const accounts = player.riotAccounts ?? []; // 백엔드 배포 전엔 필드가 없다
  const primary = accounts.find((a) => a.primaryAccount);
  const secondary = accounts.filter((a) => !a.primaryAccount);
  const initialTeamId = player.currentTeamId ? String(player.currentTeamId) : NO_TEAM;

  // 다이얼로그는 행에 상주(마운트 유지)라, 열 때마다 최신 행 값으로 리셋
  const handleOpenChange = (next: boolean) => {
    setOpen(next);
    if (next) {
      setTeamId(initialTeamId);
      setImage({ url: player.imageUrl, locked: player.imageLocked });
      setEditingAccount(false);
      setRegion("KR");
      setRiotId("");
      setCheck(null);
    }
  };

  // 사진 업로드는 multipart라 dataProvider(JSON 전용)를 타지 않고 직접 호출한다.
  // 서버가 파일 저장 + image_url 갱신 + 잠금까지 처리하므로 즉시 반영된다.
  const uploadImage = async (file: File) => {
    setImageBusy(true);
    try {
      const body = new FormData();
      body.append("file", file);
      const token = await getValidToken();
      const res = await fetch(`${API_URL}/api/admin/players/${player.id}/image`, {
        method: "POST",
        headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body,
      });
      if (!res.ok) {
        const message = await res.json().then(
          (b) => b?.message ?? `${res.status} ${res.statusText}`,
          () => `${res.status} ${res.statusText}`
        );
        throw new Error(message);
      }
      const updated: Player = await res.json();
      setImage({ url: updated.imageUrl, locked: updated.imageLocked });
      toast.success("사진 변경 완료", { description: teamLabel(updated) });
      refreshList();
    } catch (e) {
      toast.error("사진 업로드 실패", { description: e instanceof Error ? e.message : undefined });
    } finally {
      setImageBusy(false);
    }
  };

  const unlockImage = async () => {
    setImageBusy(true);
    try {
      const updated: Player = await http(`/api/admin/players/${player.id}`, undefined, {
        method: "PUT",
        body: { unlockImage: true },
      });
      setImage({ url: updated.imageUrl, locked: updated.imageLocked });
      toast.success("자동 사진으로 되돌림", { description: "다음 자동 동기화부터 사진이 갱신됩니다" });
      refreshList();
    } catch (e) {
      toast.error("되돌리기 실패", { description: e instanceof Error ? e.message : undefined });
    } finally {
      setImageBusy(false);
    }
  };

  // 저장 전 확인: Riot 계정 실존·지역·레벨·티어를 그 자리에서 조회한다(저장 안 함).
  const verify = async () => {
    const key = { riotId: riotId.trim(), region };
    setVerifying(true);
    try {
      const result: Verification = await http("/api/admin/riot-accounts/verify", new URLSearchParams(key));
      setCheck({ ...key, result });
    } catch (e) {
      setCheck({ ...key, result: e instanceof Error ? e.message : "검증 실패" });
    } finally {
      setVerifying(false);
    }
  };
  // 결과는 지금 입력과 키가 같을 때만 유효. 검증 중 입력을 바꾸거나 모달을 닫았다 열면 늦게 온 응답이
  // 다른 입력의 결과로 쓰여 검증 안 된 계정이 저장될 수 있다 — 키가 다르면 없는 결과로 본다.
  const verified =
    check && check.riotId === riotId.trim() && check.region === region ? check.result : null;

  const teamChanged = teamId !== initialTeamId;
  const accountReady =
    editingAccount && typeof verified === "object" && !!verified?.accountFound && !!verified.summonerFound;
  // 계정 변경 모드인데 검증 전이면 저장을 막는다 — 팀만 저장되고 계정은 조용히 빠지는 걸 방지.
  const canSave = (teamChanged || accountReady) && (!editingAccount || accountReady) && !saving;

  // 바뀐 것만 순서대로: 팀 PUT → 계정 POST. 마지막 응답의 선수명·팀을 토스트로 보여 엉뚱한 선수인지 확인.
  const save = async () => {
    setSaving(true);
    let teamSaved = false;
    try {
      let updated: Player | undefined;
      if (teamChanged) {
        updated = await http(`/api/admin/players/${player.id}`, undefined, {
          method: "PUT",
          body: teamId === NO_TEAM ? { clearCurrentTeam: true } : { currentTeamId: Number(teamId) },
        });
        teamSaved = true;
      }
      if (accountReady) {
        updated = await http(`/api/admin/players/${player.id}/solo-rank-account`, undefined, {
          method: "POST",
          body: { riotId: riotId.trim(), region },
        });
      }
      toast.success("저장 완료", {
        description: `${teamLabel(updated!)}${accountReady ? ` · ${riotId.trim()}` : ""}`,
      });
      setOpen(false);
    } catch (e) {
      const message = e instanceof Error ? e.message : "잠시 후 다시 시도해 주세요";
      // 팀 PUT 은 이미 커밋됐는데 계정 POST 만 실패한 경우 — 둘 다 실패한 걸로 오해하지 않게 나눠 알린다.
      toast.error(teamSaved ? "일부만 저장됨" : "저장 실패", {
        description: teamSaved ? `소속팀은 저장됨 · 알림 계정 저장 실패: ${message}` : message,
      });
    } finally {
      setSaving(false);
      refreshList(); // 팀 PUT 만 성공하고 계정 POST 가 실패해도 목록은 맞춘다
    }
  };

  const verifyFailed =
    typeof verified === "string" || (verified && (!verified.accountFound || !verified.summonerFound));

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label="선수 수정">
          <Pencil className="size-4" />
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>선수 정보 수정 · {player.name}</DialogTitle>
        </DialogHeader>

        {/* 소속팀 */}
        <div className="space-y-2">
          <Label>소속팀</Label>
          <Select value={teamId} onValueChange={setTeamId}>
            <SelectTrigger className="w-full">
              <SelectValue placeholder="팀 선택" />
            </SelectTrigger>
            <SelectContent>
              {/* 옵션은 LCK 팀뿐이라 LCK CL·해외 선수는 현재 팀이 목록에 없다. 값과 맞는 항목이 없으면
                  Radix 가 빈칸을 그려 "소속 없음"으로 오해된다 — 현재 팀을 항목으로 하나 넣어 준다. */}
              {player.currentTeamId && !teams?.data.some((t) => t.id === player.currentTeamId) && (
                <SelectItem value={String(player.currentTeamId)}>
                  {player.currentTeamName ?? `팀 #${player.currentTeamId}`}
                </SelectItem>
              )}
              {(teams?.data ?? []).map((t) => (
                <SelectItem key={t.id} value={String(t.id)}>
                  {t.name}
                </SelectItem>
              ))}
              <SelectItem value={NO_TEAM}>소속 없음</SelectItem>
            </SelectContent>
          </Select>
          <p className="text-xs text-muted-foreground">과거 경기 기록·통계에는 영향 없음.</p>
        </div>

        {/* 사진 */}
        <div className="space-y-2 border-t pt-4">
          <Label>사진</Label>
          <div className="flex items-center gap-3">
            <EntityAvatar src={image.url} name={player.name} className="size-14 shrink-0 border" />
            <Button
              variant="outline"
              size="sm"
              disabled={imageBusy}
              onClick={() => fileRef.current?.click()}
            >
              {imageBusy ? "처리 중…" : "사진 바꾸기"}
            </Button>
            {image.locked && (
              <Button
                variant="link"
                size="xs"
                className="text-muted-foreground"
                disabled={imageBusy}
                onClick={unlockImage}
              >
                자동 사진으로 되돌리기
              </Button>
            )}
            <input
              ref={fileRef}
              type="file"
              accept="image/webp,image/png,image/jpeg"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = ""; // 같은 파일 재선택도 onChange 가 뜨게
                if (file) uploadImage(file);
              }}
            />
          </div>
          <p className="text-xs text-muted-foreground">webp·png·jpeg, 2MB 이하. 고르면 바로 저장됨.</p>
        </div>

        {/* 알림 계정 */}
        <div className="space-y-2 border-t pt-4">
          <Label>알림 계정</Label>
          {!editingAccount ? (
            <div className="flex items-center justify-between gap-2 text-sm">
              {primary ? <AccountText account={primary} /> : <span className="text-muted-foreground">알림 계정 없음</span>}
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  // 지역은 현재 주계정 지역으로 미리 채운다(보통 같은 지역 계정으로 바꾸므로)
                  const current = primary && regionLabel(primary.platform);
                  setRegion(current && REGIONS.includes(current) ? current : "KR");
                  setEditingAccount(true);
                }}
              >
                {primary ? "변경" : "추가"}
              </Button>
            </div>
          ) : (
            <>
              <div className="flex items-center gap-2">
                <Select
                  value={region}
                  onValueChange={setRegion}
                >
                  <SelectTrigger className="w-20 shrink-0">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {REGIONS.map((r) => (
                      <SelectItem key={r} value={r}>
                        {r}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Input
                  value={riotId}
                  onChange={(e) => {
                    setRiotId(e.target.value);
                  }}
                  placeholder="이름#태그"
                />
                <Button
                  variant="outline"
                  size="sm"
                  disabled={!/^.+#.+$/.test(riotId.trim()) || verifying}
                  onClick={verify}
                >
                  {verifying ? "확인 중…" : "검증"}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setEditingAccount(false);
                    setRiotId("");
                    setCheck(null);
                  }}
                >
                  취소
                </Button>
              </div>
              {verified !== null && (
                <p className={verifyFailed ? "pl-1 text-xs text-destructive" : "pl-1 text-xs text-muted-foreground"}>
                  {typeof verified === "string" ? (
                    verified
                  ) : (
                    <>
                      {summarize(verified)}
                      {verified.message && ` — ${verified.message}`}
                      {verified.opggUrl && (
                        <>
                          {" · "}
                          <a href={verified.opggUrl} target="_blank" rel="noreferrer" className="underline">
                            op.gg
                          </a>
                        </>
                      )}
                    </>
                  )}
                </p>
              )}
              <p className="text-xs text-muted-foreground">
                검증에 성공해야 저장할 수 있음. 저장하면 이 계정이 주계정이 되고 랭크 알림에 바로 쓰임.
              </p>
            </>
          )}
        </div>

        {/* 보조 계정 — 읽기 전용 */}
        {secondary.length > 0 && (
          <div className="space-y-1 border-t pt-4">
            <Label>보조 계정</Label>
            {secondary.map((a) => (
              <p key={a.id} className="text-sm">
                <AccountText account={a} />
              </p>
            ))}
          </div>
        )}

        <DialogFooter>
          <Button disabled={!canSave} onClick={save}>
            {saving ? "저장 중…" : "저장"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function AccountText({ account }: { account: RiotAccount }) {
  return (
    <span>
      {account.riotId} <span className="text-muted-foreground">· {regionLabel(account.platform)}</span>
    </span>
  );
}
