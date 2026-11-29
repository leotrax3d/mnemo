import type { ObjectType } from "@mnemo/core";
import { Archive, Download, FileText, Layers } from "lucide-react";
import { useState } from "react";
import { ArchiveExportDialog } from "@/components/subjects/archive-dialogs";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { t } from "@/i18n";
import { objectArchivePath } from "@/lib/archive";

type Format = "pdf" | "apkg";

/** What each object type exports to, and how the menu names it. */
function exportOptions(type: ObjectType): { format: Format; label: string }[] {
  switch (type) {
    case "deck":
    case "vocab":
      return [
        { format: "pdf", label: t("export.cardSheets") },
        { format: "apkg", label: t("export.anki") },
      ];
    case "sheet":
    case "mindmap":
    case "quiz":
      return [{ format: "pdf", label: t("export.pdf") }];
    case "math_generator":
      return [{ format: "pdf", label: t("export.worksheet") }];
    default:
      return [];
  }
}

/**
 * Download links (plain `<a download>`): the browser streams the file from the API, with the
 * session cookie when remote access is on.
 */
export function ExportMenu({
  type,
  base,
  title,
}: {
  type: ObjectType;
  base: string;
  title: string;
}) {
  const options = exportOptions(type);
  const archive = objectArchivePath(base);
  const [share, setShare] = useState(false);
  if (options.length === 0 && !archive) return null;
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="sm" className="pointer-coarse:h-11">
            <Download />
            {t("export.button")}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {options.map((o) => {
            const Icon = o.format === "apkg" ? Layers : FileText;
            return (
              <DropdownMenuItem key={o.format} asChild>
                <a href={`${base}?format=${o.format}`} download>
                  <Icon />
                  {o.label}
                </a>
              </DropdownMenuItem>
            );
          })}
          {archive && (
            <DropdownMenuItem onSelect={() => setShare(true)}>
              <Archive />
              {t("archive.format")}
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {archive && share && (
        <ArchiveExportDialog path={archive} title={title} close={() => setShare(false)} />
      )}
    </>
  );
}
