import { useTable } from "@refinedev/core";
import { Lock } from "lucide-react";
import { DataTable, type Column } from "@/components/data-table";
import { LeagueSelect } from "@/components/league-select";
import { DeleteRowButton } from "@/components/delete-row-button";
import { EntityAvatar } from "@/components/entity-avatar";
import { PlayerEditDialog } from "./edit-dialogs";

// 서버가 실제로 추적하는 계정. 켜진 것만, 주계정 먼저.
export type RiotAccount = {
  id: number;
  playerId: number;
  riotId: string;
  platform: string; // KR, NA1, EUW1 …
  primaryAccount: boolean;
  enabled: boolean;
};

export type Player = {
  id: number;
  name: string;
  realName: string;
  role: string;
  age: number;
  imageUrl: string | null;
  currentTeamId: number | null;
  currentTeamName: string | null;
  imageLocked: boolean;
  gameAccounts: string | null;
  gameAccountsLocked: boolean;
  riotAccounts?: RiotAccount[]; // 백엔드 배포 전엔 없음
};

// ponytail: riotAccounts 백엔드 배포 전 폴백 — 크롤러 목록(gameAccounts JSON)을 KR 먼저로 표시.
// 배포 후엔 riotAccounts 가 항상 오므로 이 함수째 지운다.
function legacyRiotIds(raw: string | null): string[] {
  try {
    const arr: { region?: string; riotId?: string }[] = JSON.parse(raw ?? "[]");
    if (!Array.isArray(arr)) return [];
    return arr
      .sort((a, b) => Number(b.region === "KR") - Number(a.region === "KR"))
      // 크롤러가 붙인 잔여 텍스트("… Unranked")는 태그 뒤 첫 공백에서 자른다
      .map((a) => a.riotId?.match(/^(.*#\S+)/)?.[1] ?? a.riotId ?? "")
      .filter(Boolean);
  } catch {
    return [];
  }
}

export const PlayerList = () => {
  // 기본 정렬: 선수명 가나다/알파벳순. 기본 리그 LCK — 리그가 많아 초기 화면을 좁힌다.
  const { result, tableQuery, sorters, setSorters, filters, setFilters, currentPage, setCurrentPage, pageCount } =
    useTable<Player>({
      resource: "players",
      sorters: { initial: [{ field: "name", order: "asc" }] },
      filters: { initial: [{ field: "league", operator: "eq", value: "LCK" }] },
    });

  // 콤보박스 표시값은 로컬 state 가 아니라 실제 필터에서 읽는다. syncWithLocation 이 켜져 있어
  // URL 이 필터의 소유자인데, 로컬 state 로 라벨을 그리면 "리그 전체"로 검색한 URL 을 다시 열었을 때
  // 라벨만 LCK 로 남아 전체 결과를 LCK 결과로 착각한다(실제로 그렇게 오독했다).
  const league =
    (filters.find((f) => "field" in f && f.field === "league")?.value as string | undefined) ?? "";

  // "merge": 리그 필터만 교체하고 q(검색) 필터는 유지
  const changeLeague = (next: string) =>
    setFilters([{ field: "league", operator: "eq", value: next }], "merge");

  // 수정 버튼은 모든 리그 선수에게 노출한다(LCK CL·해외 선수도 팀·사진·알림 계정 수정 가능).
  const columns: Column<Player>[] = [
    { key: "id", title: "ID", sortable: true },
    {
      key: "imageUrl",
      title: "이미지",
      render: (row) => (
        <span className="flex items-center gap-1">
          <EntityAvatar src={row.imageUrl} name={row.name} />
          {row.imageLocked && <Lock className="size-3 text-muted-foreground" aria-label="수동 고정" />}
        </span>
      ),
    },
    { key: "name", title: "선수명", sortable: true },
    { key: "realName", title: "실명" },
    { key: "currentTeamName", title: "소속팀", render: (row) => row.currentTeamName ?? "-" },
    {
      key: "gameAccounts",
      title: "솔랭 계정",
      render: (row) => {
        // 주계정 1개 + 개수만 표시. 전체는 수정 다이얼로그에서.
        const ids = row.riotAccounts
          ? row.riotAccounts.map((a) => a.riotId)
          : legacyRiotIds(row.gameAccounts);
        return (
          <span className="flex items-center gap-1 text-sm whitespace-nowrap">
            {ids.length ? ids[0] : "-"}
            {ids.length > 1 && (
              <span className="text-muted-foreground">외 {ids.length - 1}</span>
            )}
            {row.gameAccountsLocked && (
              <Lock className="size-3 text-muted-foreground" aria-label="수동 고정" />
            )}
          </span>
        );
      },
    },
    { key: "role", title: "포지션" },
    { key: "age", title: "나이", sortable: true },
    {
      key: "actions",
      title: "관리",
      render: (row) => (
        <span className="flex items-center">
          <PlayerEditDialog player={row} />
          <DeleteRowButton resource="players" id={row.id} label={row.name} />
        </span>
      ),
    },
  ];

  return (
    <section className="space-y-4">
      <h1 className="text-2xl font-semibold">선수</h1>
      <DataTable
        columns={columns}
        rows={result?.data ?? []}
        rowKey="id"
        isLoading={tableQuery.isLoading}
        sorters={sorters}
        setSorters={setSorters}
        pagination={{ currentPage, pageCount, setCurrentPage }}
        onSearch={(q) => setFilters([{ field: "q", operator: "contains", value: q }], "merge")}
        searchPlaceholder="선수명·실명 검색"
        filterSlot={<LeagueSelect value={league} onChange={changeLeague} />}
      />
    </section>
  );
};
