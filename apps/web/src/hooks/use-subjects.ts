import type { SubjectDto, SubjectGroup, SubjectStructure } from "@mnemo/core";
import { useQuery } from "@tanstack/react-query";
import { ApiError, api, qk, queryClient } from "@/lib/api";

const structureKey = ["subject-structure"] as const;
const subjectsKey = ["subjects"] as const;

export function useSubjectStructure() {
  return useQuery({
    queryKey: structureKey,
    queryFn: async () => {
      try {
        return await api<SubjectStructure>("GET", "/subject-structure");
      } catch (error) {
        if (error instanceof ApiError && error.status === 404) return null;
        throw error;
      }
    },
  });
}

export function useSubjects(enabled: boolean) {
  return useQuery({
    queryKey: subjectsKey,
    queryFn: () => api<SubjectDto[]>("GET", "/subjects"),
    enabled,
  });
}

export function updateSubjectStructure(structure: SubjectStructure) {
  queryClient.setQueryData(structureKey, structure);
  void queryClient.invalidateQueries({ queryKey: subjectsKey });
}

export async function refreshSubjects() {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: structureKey }),
    queryClient.invalidateQueries({ queryKey: subjectsKey }),
    queryClient.invalidateQueries({ queryKey: qk.workspaces }),
  ]);
}

export function subjectGroups(
  structure: SubjectStructure,
): { group: SubjectGroup; name: string }[] {
  const entries: { group: SubjectGroup; name: string }[] = [];
  function collect(groups: SubjectGroup[], parent: string) {
    for (const group of groups) {
      const name = parent ? `${parent} / ${group.name}` : group.name;
      entries.push({ group, name });
      collect(
        group.children.filter((child): child is SubjectGroup => child.kind === "group"),
        name,
      );
    }
  }
  collect(structure.groups, "");
  return entries;
}
