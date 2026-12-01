import { In } from "typeorm";
import { Carpeta } from "../entities/carpeta";
import { Archivos } from "../entities/archivos";

const SEARCHABLE_SECTIONS = ["suh", "ci", "sst", "sgc"] as const;

interface SgcSearchScope {
  departmentUserId?: number;
  hasGlobalAccess: boolean;
}

interface SearchBreadcrumbItem {
  id: number;
  name: string;
}

export class SgcSearchService {
  static async search(query: string, scope: SgcSearchScope) {
    if (!scope.hasGlobalAccess && scope.departmentUserId === undefined) {
      return { folders: [], files: [] };
    }

    const normalizedQuery = query.trim().toLocaleLowerCase();
    const departmentFilter = scope.hasGlobalAccess ? {} : { departmentId: scope.departmentUserId! };
    const [matchingFolders, matchingFiles] = await Promise.all([
      Carpeta.createQueryBuilder("folder")
        .leftJoinAndSelect("folder.departmentRelation", "department")
        .where("folder.seccion IN (:...sections)", { sections: SEARCHABLE_SECTIONS })
        .andWhere(scope.hasGlobalAccess ? "1 = 1" : "folder.idDepartment = :departmentId", departmentFilter)
        .andWhere("LOCATE(:query, LOWER(folder.name)) > 0", { query: normalizedQuery })
        .orderBy("folder.seccion", "ASC")
        .addOrderBy("folder.path", "ASC")
        .addOrderBy("folder.name", "ASC")
        .getMany(),
      Archivos.createQueryBuilder("file")
        .innerJoinAndSelect("file.folderRelation", "folder")
        .where("folder.seccion IN (:...sections)", { sections: SEARCHABLE_SECTIONS })
        .andWhere(scope.hasGlobalAccess ? "1 = 1" : "folder.idDepartment = :departmentId", departmentFilter)
        .andWhere("LOCATE(:query, LOWER(file.name)) > 0", { query: normalizedQuery })
        .orderBy("folder.seccion", "ASC")
        .addOrderBy("folder.path", "ASC")
        .addOrderBy("file.name", "ASC")
        .getMany(),
    ]);

    const ancestors = await this.loadAncestors(
      [...matchingFolders.map((folder) => folder.parentFolderId), ...matchingFiles.map((file) => file.folderId)],
      scope
    );

    return {
      folders: matchingFolders.flatMap((folder) => {
        const breadcrumb = this.buildBreadcrumb(folder.parentFolderId, ancestors);
        return breadcrumb === null ? [] : [{
          id: folder.id,
          name: folder.name,
          path: this.formatSearchPath(folder.seccion, folder.path),
          parentId: folder.parentFolderId,
          idDepartment: folder.idDepartment,
          icon: folder.icon ?? null,
          createdAt: folder.createdAt,
          updatedAt: folder.updateAt,
          departmentRelation: folder.departmentRelation,
          section: folder.seccion,
          breadcrumb,
        }];
      }),
      files: matchingFiles.flatMap((file) => {
        const breadcrumb = this.buildBreadcrumb(file.folderId, ancestors);
        return breadcrumb === null ? [] : [{
          id: String(file.id),
          name: file.name,
          size: file.size,
          mimeType: file.mimeType,
          createdAt: file.createdAt,
          updatedAt: file.updateAt,
          path: this.formatSearchPath(file.folderRelation.seccion, file.path),
          section: file.folderRelation.seccion,
          folderId: file.folderId,
          breadcrumb,
        }];
      }),
    };
  }

  private static formatSearchPath(section: string, path: string): string {
    const normalizedPath = path.replace(/\\/g, "/").replace(/^\/+/, "");
    const relativePath = normalizedPath.replace(/^SistemaGestionCalidad\/?/, "");
    return `/${section}/${relativePath}`;
  }
  private static async loadAncestors(folderIds: Array<number | null>, scope: SgcSearchScope) {
    const ancestors = new Map<number, Carpeta>();
    let pendingIds = [...new Set(folderIds.filter((id): id is number => id !== null))];
    const departmentFilter = scope.hasGlobalAccess ? {} : { idDepartment: scope.departmentUserId! };

    while (pendingIds.length > 0) {
      const currentIds = pendingIds.filter((id) => !ancestors.has(id));
      if (currentIds.length === 0) break;

      const folders = await Carpeta.find({
        where: {
          id: In(currentIds),
          seccion: In(SEARCHABLE_SECTIONS),
          ...departmentFilter,
        },
      });

      pendingIds = [];
      folders.forEach((folder) => {
        ancestors.set(folder.id, folder);
        if (folder.parentFolderId !== null && !ancestors.has(folder.parentFolderId)) {
          pendingIds.push(folder.parentFolderId);
        }
      });
    }

    return ancestors;
  }

  private static buildBreadcrumb(
    parentFolderId: number | null,
    ancestors: Map<number, Carpeta>
  ): SearchBreadcrumbItem[] | null {
    const breadcrumb: SearchBreadcrumbItem[] = [];
    const visited = new Set<number>();
    let folderId = parentFolderId;

    while (folderId !== null) {
      if (visited.has(folderId)) return null;
      visited.add(folderId);
      const folder = ancestors.get(folderId);
      if (!folder) return null;
      breadcrumb.push({ id: folder.id, name: folder.name });
      folderId = folder.parentFolderId;
    }

    return breadcrumb.reverse();
  }
}