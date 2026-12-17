import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Alert,
  Button,
  Card,
  Input,
  message,
  Modal,
  Select,
  Space,
  Typography,
  Upload,
} from "antd";
import {
  CheckOutlined,
  DeleteOutlined,
  SearchOutlined,
  UploadOutlined,
} from "@ant-design/icons";
import { Department } from "../WorkStatus/WorkStatusMode";
import { departmentLabelOf } from "../Department/departmentUtils";
import { normalizeLocation } from "../constants/options";
import { fetchDepartments } from "../Department/DepartmentManagement.API";
import {
  PERSONNEL_IMPORT_ACCEPT,
  PERSONNEL_IMPORT_FORMAT_HINT,
  PersonnelImportRow,
  parsePersonnelFile,
  validatePersonnelImportRows,
} from "./personnelImport";
import {
  PersonnelDeleteResponse,
  PersonnelImportAbortedError,
  PersonnelImportApiResult,
  PersonnelNotFoundError,
  deletePersonnel,
  fetchPersonnelCount,
  fetchPersonnelInfo,
  importPersonnelRows,
  savePersonnel,
} from "./Personnel.API";
import { notifySystemError } from "../utils/systemError";
import { apiErrorMessage } from "../utils/errorMessage";
import { messageInfo as t } from "../constants/messages";
import type { PersonnelInfoScreenProps } from "./PersonnelMode";

const { Title, Text } = Typography;

/** 解析結果の行をバックエンドへ送る形式へ変換する */
const toApiRows = (rows: PersonnelImportRow[]) =>
  rows.map((r) => ({
    employeeNo: r.employeeNo,
    name: r.name,
    role: r.role,
    department: r.department,
    departmentAlias: r.departmentAlias,
    workLocation: r.workLocation,
    // NOTE: line は「プレビュー表での行番号」。バックエンドが返す警告の
    //       「n行目」もこの値になるため、ユーザーが見ている表の行と一致する。
    //       （空行などをスキップした Excel の行番号ではない）
    line: r.line,
  }));

/**
 * 要員情報 画面（メニュー「要員情報」で切り替わる画面）
 * 社員番号を入力すると、該当する要員の 役割・名前・所属 を表示する。
 * すべての項目は編集でき、存在しない社員番号を検索した場合は「未登録」のメッセージを表示する。
 */
const PersonnelInfoScreen: React.FC<PersonnelInfoScreenProps> = ({
  year,
  personnel,
  operatorId,
  onSubmit,
  onImport,
  onDelete,
  active = true,
}) => {
  /**
   * 部門マスタ（所属の選択肢）。
   *
   * NOTE: この画面は要員を DB へ直接登録するため、所属も DB の
   *       jn_department_master から取得する（App の store.departments は
   *       モックで、departmentId が 'dept-0001' 形式のため使えない）。
   */
  const [departments, setDepartments] = useState<Department[]>([]);
  /** 部門マスタ取得中フラグ（所属が選べない理由を画面に出すため） */
  const [loadingDepartments, setLoadingDepartments] = useState(true);
  /**
   * 部門マスタの取得に失敗したか（空との区別に使う）。
   * システムエラー時も取得に失敗するため true にする（グローバルの
   * システムエラー画面への遷移も notifySystemError で行われる）。
   */
  const [departmentsError, setDepartmentsError] = useState(false);

  /** 登録要員数をバックエンドから取得する */
  const reloadPersonnelCount = useCallback(async () => {
    try {
      const res = await fetchPersonnelCount(year);
      let message = ``;
      if (
        res.totalDeptAll !== 0 &&
        (res.totalDeptTJ !== 0 || res.totalPartner !== 0)
      ) {
        message = `現在の登録要員数：${res.totalDeptAll} 名（内`;
      } else {
        message = `現在の登録要員数：${res.totalDeptAll} 名`;
      }

      if (res.totalDeptTJ !== 0 && res.totalPartner === 0) {
        message = `${message}  天津要員：${res.totalDeptTJ} 名）`;
      } else if (res.totalDeptTJ === 0 && res.totalPartner !== 0) {
        message = `${message}  協力社員：${res.totalPartner} 名）`;
      } else if (res.totalDeptTJ !== 0 && res.totalPartner !== 0) {
        message = `${message}  天津要員：${res.totalDeptTJ} 名　協力社員：${res.totalPartner} 名）`;
      }
      setCountMessage(message);
    } catch (e) {
      // 取得できなかった場合は 0 件ではなく「-」を表示する（画面は操作可能なまま）
      // システムエラーはグローバル画面へ、業務エラーは画面内で通知する
      if (!notifySystemError(e)) {
        message.error(apiErrorMessage(e, t("E_KADOU_088")));
      }
      setCountMessage(`現在の登録要員数：0 名`);
    }
  }, [year]);

  // 年度が変わったとき・この画面が表示されたときに部門マスタを取り直す。
  // ※全画面は常時マウントされているため、部門管理で部門を追加して戻ってきても
  //   再取得が走らない。「表示中（active）」になったタイミングで取り直して
  //   所属の選択肢に最新の部門を反映する。
  useEffect(() => {
    if (!active) return;
    let alive = true;
    setLoadingDepartments(true);
    setDepartmentsError(false);
    reloadPersonnelCount();
    (async () => {
      try {
        const list = await fetchDepartments(year);
        if (!alive) return;
        setDepartments(list);
      } catch (e) {
        // 取得できなかった場合は空にする（所属が必須のため登録はできない）
        // システムエラーはグローバル画面へ、業務エラーは画面内で通知する
        if (!notifySystemError(e)) {
          setDepartmentsError(true);
        }
        if (!alive) return;
        setDepartments([]);
      } finally {
        // NOTE: アンマウント済みでもフラグは必ず戻す。
        //       （alive 判定で return してしまうと loading のまま固まる）
        if (alive) setLoadingDepartments(false);
      }
    })();

    return () => {
      alive = false;
    };
  }, [year, active, reloadPersonnelCount]);

  // 入力中の社員番号
  const [employeeNo, setEmployeeNo] = useState("");
  // 役割（編集可）
  const [role, setRole] = useState("");
  // 名前（編集可）
  const [name, setName] = useState("");
  // 所属（編集可。部門マスタの departmentId）
  const [deptId, setDeptId] = useState<string | undefined>(undefined);
  /**
   * 所属の未選択エラーを表示するか。
   * 登録（保存）を押したときに未選択だった場合だけ true にする。
   * 所属を選択すると解除する。
   */
  const [deptError, setDeptError] = useState(false);
  // 一括読み込み：ファイル解析中フラグ
  const [importing, setImporting] = useState(false);
  // 一括読み込み：解析結果（プレビュー用。null = ダイアログ非表示）
  const [importRows, setImportRows] = useState<PersonnelImportRow[] | null>(
    null,
  );
  // 一括読み込み：ファイル名 / 読み取り元 / 取り込まなかった行の警告
  const [importFileName, setImportFileName] = useState("");
  const [importSource, setImportSource] = useState("");
  const [importWarnings, setImportWarnings] = useState<string[]>([]);
  /**
   * 一括取り込みの事前検証（dryRun）結果。
   * 重複がある場合は「上書きして取り込む／中止」を選ばせる。
   * null = 未検証
   */
  const [importCheck, setImportCheck] =
    useState<PersonnelImportApiResult | null>(null);
  // 登録要員数（jn_personnel_master の件数。バックエンドから取得）
  const [countMessage, setCountMessage] = useState<string | null>(null);
  // 検索（バックエンド呼び出し）中フラグ
  const [searching, setSearching] = useState(false);
  // 一括取り込みをバックエンドへ送信中フラグ
  const [submittingImport, setSubmittingImport] = useState(false);
  // 保存（バックエンド呼び出し）中フラグ
  const [saving, setSaving] = useState(false);
  /**
   * 削除確認ダイアログの対象（null = ダイアログ非表示）。
   */
  const [deleteTarget, setDeleteTarget] = useState<{
    employeeNo: string;
    name: string;
  } | null>(null);
  /** 削除処理（実行）中フラグ */
  const [deleting, setDeleting] = useState(false);
  /**
   * 入力チェック結果（入力欄の下に赤字で表示する）。
   * '' = エラーなし。フォーカスが外れたタイミングで判定する。
   */
  const [employeeNoError, setEmployeeNoError] = useState("");
  const [roleError, setRoleError] = useState("");
  const [nameError, setNameError] = useState("");

  /**
   * 直近の検索（または保存）が成功した社員番号。
   * 入力欄の社員番号がこれと一致している間だけ「DB で確認済み」とみなす。
   * 入力内容が変わると無効になる（＝ボタンの表示が「保存する」に戻る）。
   */
  const [verifiedNo, setVerifiedNo] = useState("");
  /** verifiedNo の社員番号が DB に存在したか（true: 更新／削除が可能） */
  const [verifiedExists, setVerifiedExists] = useState(false);
  /**
   * 所属のロック状態。
   * 検索で DB に存在した要員は所属を変更できない（社員番号を変更すると解除する）。
   */
  const [deptLocked, setDeptLocked] = useState(false);
  /**
   * 検索（または保存）時点の入力内容のスナップショット。
   * 「更新する」を押したときに変更があったかを判定するために使う。
   * null = 未検索（比較対象なし）
   */
  const [original, setOriginal] = useState<{
    name: string;
    role: string;
    deptId: string | undefined;
  } | null>(null);

  /** 部門名 → 部門ID（一括取り込み後の表示用。部門マスタから引く） */
  const deptIdByName = useMemo(
    () => new Map(departments.map((d) => [d.name, d.departmentId])),
    [departments],
  );

  /**
   * 一括取り込み：「E 列（所属部門）× N 列（労働関係所属地）」で部門マスタを照合する。
   *
   * 照合ルール（仕様）：
   *   E 列 → 部門マスタの「部門別名（department_alisa）」
   *   N 列 → 部門マスタの「拠点（location）」
   *   両方が一致した部門だけを候補とする（完全一致・全半角/大文字小文字は正規化）。
   *
   * NOTE: N 列は「天津」「済南」のような中国語/日本語表記、部門マスタの location は
   *       「TJ」「JN」の英字コードで保持されているため、normalizeLocation() で
   *       同じコードへ揃えてから比較する（天津 → TJ / 済南・济南 → JN）。
   *
   * 一致した場合は所属（部門名称）と部門ID を確定する。
   * 一致しない場合は department を空にし、取り込み不可の「問題」として表示する
   * （所属の手動変更は行わない）。
   */
  const resolveImportDepartment = useCallback(
    (row: PersonnelImportRow): PersonnelImportRow => {
      const normalize = (v: string | undefined) =>
        (v ?? "")
          .replace(/\u3000/g, " ")
          .trim()
          .toLowerCase();
      const alias = normalize(row.departmentAlias);
      // 拠点は表記ゆれ（済南/JN・天津/TJ）を吸収してから比較する
      const loc = normalizeLocation(row.workLocation);

      // E 列（部門別名）× N 列（拠点）の両方が一致する部門だけを候補にする。
      // NOTE: 部門マスタの location が「TI」「TJ12」など想定外の値の場合は
      //       一致しない（normalizeLocation で undefined になる）ため、
      //       その行は「所属を特定できない」問題として取り込みを止める。
      const hit = loc
        ? departments.filter(
            (d) =>
              normalize(d.alisa) === alias &&
              normalizeLocation(d.location) === loc,
          )
        : [];

      // 一致が 1 件に絞れたときだけ確定する（同名・同拠点が複数ある場合は確定しない）
      if (hit.length === 1) {
        return {
          ...row,
          department: hit[0].name,
          departmentId: hit[0].departmentId,
          departmentAutoMatched: true,
        };
      }
      return {
        ...row,
        department: "",
        departmentId: undefined,
        departmentAutoMatched: false,
      };
    },
    [departments],
  );

  /**
   * 一括取り込みで「既存データと重複（＝上書き）」となる社員番号。
   *
   * NOTE: 画面の personnel（App のストア）はモックで DB と一致しないため、
   *       判定にはバックエンドの事前検証（dryRun）の結果を使う。
   */
  const importDuplicatedNos = useMemo(
    () => new Set(importCheck?.duplicatedEmployeeNos ?? []),
    [importCheck],
  );

  /** 入力中の社員番号が、検索済みかつ DB に存在する要員か（更新／削除ボタンの表示に使用） */
  const isVerified = verifiedNo !== "" && verifiedNo === employeeNo.trim();
  const isExisting = isVerified && verifiedExists;

  // --- 入力チェック -----------------------------------------------
  /** 社員番号：5 桁以内の半角数字のみ */
  const validateEmployeeNo = (v: string): string => {
    const value = v.trim();
    if (value === "") return t("E_KADOU_082");
    if (!/^[0-9]{1,5}$/.test(value)) {
      return t("E_KADOU_083");
    }
    return "";
  };

  /** 役割：必須・6 桁以内の半角英数字のみ */
  const validateRole = (v: string): string => {
    const value = v.trim();
    if (value === "") return t("E_KADOU_084");
    if (!/^[a-zA-Z0-9]{1,6}$/.test(value)) {
      return t("E_KADOU_085");
    }
    return "";
  };

  /** 名前：20 文字以内 */
  const validateName = (v: string): string => {
    if (v.trim().length > 20) {
      return t("E_KADOU_087");
    }
    return "";
  };

  /** 社員番号の入力チェック（フォーカスアウト時に呼ぶ） */
  const handleEmployeeNoBlur = () => {
    // 空欄はフォーカスアウト時にエラーにしない（必須エラーは送信時に出す）
    if (employeeNo.trim() === "") {
      setEmployeeNoError("");
      return;
    }
    setEmployeeNoError(validateEmployeeNo(employeeNo));
  };

  /** 役割の入力チェック（フォーカスアウト時に呼ぶ） */
  const handleRoleBlur = () => {
    // 空欄はフォーカスアウト時にエラーにしない（必須エラーは送信時に出す）
    if (role.trim() === "") {
      setRoleError("");
      return;
    }
    setRoleError(validateRole(role));
  };

  /** 名前の入力チェック（フォーカスアウト時に呼ぶ） */
  const handleNameBlur = () => {
    setNameError(validateName(name));
  };

  /**
   * 検索結果から変更があったか。
   * 未検索（original が null）の場合は true（＝比較対象なし）。
   * 保存ボタンの補助表示に使う。
   *
   * NOTE: 登録済み（isExisting）の要員は所属が変更できないため、
   *       所属は比較対象に含めない。
   */
  const isDirty =
    original === null ||
    original.name !== name.trim() ||
    original.role !== (role.trim() || "要員") ||
    (!isExisting && original.deptId !== deptId);

  /** 所属を選択したら未選択エラーを解除する */
  const handleDeptChange = (v?: string) => {
    setDeptId(v);
    if (v) setDeptError(false);
  };

  /** 入力値を初期化 */
  const handleReset = () => {
    setEmployeeNo("");
    setRole("");
    setName("");
    setDeptId(undefined);
    setDeptError(false);
    setEmployeeNoError("");
    setRoleError("");
    setNameError("");
    setDeptLocked(false);
    setVerifiedNo("");
    setVerifiedExists(false);
    setOriginal(null);
  };
  /**
   * 表示中の要員を削除する（バックエンドの DB から削除）。
   *
   * NOTE: 誤操作防止のため、必ず確認ダイアログを表示してから削除する。
   *       削除時は当年度の稼働データ（稼働表行・割当・BUFFER）も同時に
   *       削除する（週割当の条件は「年度 + 社員番号」）。確認文言は
   *       ダイアログ側で対象の社員番号・氏名と併せて表示する。
   */
  const handleDelete = () => {
    const no = employeeNo.trim();
    if (!no || !isExisting) return;

    // 削除確認ダイアログを開くだけ（周割当件数の事前取得は行わない）
    setDeleteTarget({ employeeNo: no, name: name.trim() });
  };

  /** 削除確認ダイアログで「削除」を押したときの実処理 */
  const handleDeleteConfirmed = async () => {
    if (!deleteTarget) return;
    const { employeeNo: no } = deleteTarget;
    setDeleting(true);
    let result: PersonnelDeleteResponse;
    try {
      result = await deletePersonnel(no, year);
    } catch (e) {
      if (!notifySystemError(e)) {
        message.error(apiErrorMessage(e, t("E_KADOU_090")));
      }
      return;
    } finally {
      setDeleting(false);
    }
    // 画面側（App の要員一覧）にも反映する
    onDelete(no);
    handleReset();
    setDeleteTarget(null);
    message.success(
      result.deletedWeeklyCount > 0
        ? t("I_KADOU_016", [no, result.deletedWeeklyCount])
        : t("I_KADOU_008", [no]),
    );
    // 人数の再取得は削除結果に影響しない（失敗しても削除成功の表示を維持する）
    void reloadPersonnelCount().catch(() => undefined);
  };

  /**
   * 社員番号で要員情報を表示する（バックエンド API 経由）。
   * GET /api/kadou/personnel/{employeeNo}/{year}
   * マスタに存在しない場合（404）は「未登録です」のメッセージを出すだけにする
   * （確認ダイアログ・追加／キャンセルの操作は行わない）。
   */
  const handleLookup = async (rawNo: string) => {
    const no = rawNo.trim();
    if (!no) {
      setEmployeeNoError(t("E_KADOU_082"));
      return;
    }
    // 形式チェック（5 桁以内の半角数字）。NG の場合は検索しない
    const noError = validateEmployeeNo(no);
    if (noError) {
      setEmployeeNoError(noError);
      return;
    }

    setSearching(true);
    try {
      const info = await fetchPersonnelInfo(no, year);

      // 既存の要員 → 役割・名前・所属 を入力欄へ反映する
      setEmployeeNo(info.employeeNo || no);
      setRole(info.role ?? "");
      setName(info.name ?? "");
      // 所属は部門マスタの ID で管理するため、部門名から ID へ変換する
      const deptId = info.department
        ? deptIdByName.get(info.department)
        : undefined;
      setDeptId(deptId);
      // 検索で DB に存在したことを記録する（ボタンが「更新する」＋削除表示になる）
      setVerifiedNo(no);
      setVerifiedExists(true);
      // 検索で存在が確認できたので所属は非活性（変更不可）にする
      setDeptLocked(true);
      // 検索成功時は入力欄の値が DB の値に置き換わっているため、
      // 直前の入力内容に対する赤字の警告をすべて解除する。
      setEmployeeNoError("");
      setRoleError("");
      setNameError("");
      setDeptError(false);
      // 検索成功時は、入力欄の値が DB の値に置き換わっている。
      // 注意：検索は入力チェック（形式）だけを行い、必須チェックは保存時に弾窗で出す。
      // 変更あり判定用に、検索時点の値をスナップショットしておく
      setOriginal({
        name: (info.name ?? "").trim(),
        role: (info.role ?? "").trim() || "要員",
        deptId,
      });
      message.success(t("I_KADOU_005", [no]));
    } catch (e) {
      if (e instanceof PersonnelNotFoundError) {
        // 該当なし（404）→ 確認ダイアログは表示せず、メッセージだけを出す。
        // 所属は DB に存在しない社員の値なので解除し、新規登録できる状態にする
        // （ボタンは「保存する」になる）。
        Modal.confirm({
          title: "社員番号が存在しません",
          content: `社員番号「${no}」は要員マスタに存在しません。新規要員として追加しますか？`,
          okText: "追加する",
          cancelText: "キャンセル",
          onOk: () => {
            setVerifiedNo("");
            setVerifiedExists(false);
            setDeptLocked(false);
            setDeptId(undefined);
            setOriginal(null);
            message.info(
              `社員番号「${no}」を新規追加します。役割・名前・所属を入力してください。`,
            );
          },
        });
        return;
      }
      // DB 接続不可などのシステムエラー → 「未登録」と誤表示せず、エラーを明示する
      setVerifiedNo("");
      setVerifiedExists(false);
      setDeptLocked(false);
      setOriginal(null);
      if (!notifySystemError(e)) {
        message.error(apiErrorMessage(e, t("E_KADOU_091")));
      }
    } finally {
      setSearching(false);
    }
  };

  /** 要員を DB へ保存する（新規追加／更新。画面遷移はしない） */
  const save = async (no: string, isNew: boolean) => {
    // 入力チェック（不正な値は送信しない）
    const noError = validateEmployeeNo(no);
    const rError = validateRole(role);
    const nError =
      name.trim() === "" ? t("E_KADOU_086") : validateName(name);
    setEmployeeNoError(noError);
    setRoleError(rError);
    setNameError(nError);
    if (noError || rError || nError) {
      return;
    }

    // 所属は必須（未選択のまま送信しない）
    if (!deptId) {
      setDeptError(true);
      return;
    }
    const selectedDeptId = deptId;

    setSaving(true);
    try {
      await savePersonnel(
        no,
        year,
        {
          name: name.trim(),
          departmentId: selectedDeptId,
          role: role.trim() || "要員",
        },
        operatorId,
      );

      // 画面側（App の要員一覧）にも反映する
      onSubmit({
        employeeNo: no,
        name: name.trim(),
        departmentId: selectedDeptId,
        role: role.trim() || "要員",
      });

      // 保存できたので「DB に存在する社員番号」として記録する
      // （入力欄はクリアせず、そのまま「更新する」「削除する」が使える状態にする）
      setEmployeeNo(no);
      setVerifiedNo(no);
      setVerifiedExists(true);
      // 登録済みになったため所属は非活性にする（変更は稼働表の「異動」で行う）
      setDeptLocked(true);
      // 保存後の値を新しい基準値にする（次回の「変更なし」判定用）
      setOriginal({
        name: name.trim(),
        role: role.trim() || "要員",
        deptId,
      });

      message.success(isNew ? t("I_KADOU_009", [no]) : t("I_KADOU_010", [no]));
      await reloadPersonnelCount();
    } catch (e) {
      if (!notifySystemError(e)) {
        message.error(apiErrorMessage(e, t("E_KADOU_092")));
      }
    } finally {
      setSaving(false);
    }
  };

  /**
   * 登録（追加／更新）。
   *
   * NOTE: 「DB に存在するか」は state の履歴に頼らず、送信時に必ず DB を引き直す。
   *       （入力内容を変えた直後に state が古いままだと、誤って更新扱いになるため）
   */
  const handleSubmit = async () => {
    const no = employeeNo.trim();
    // 入力チェック（空欄・形式 NG はまとめて判定し、入力欄の下に赤字で表示する）
    const noError = validateEmployeeNo(no);
    const rError = validateRole(role);
    const nError =
      name.trim() === "" ? t("E_KADOU_086") : validateName(name);
    // 所属は必須（登録済みの要員は所属変更不可のため対象外）
    const dError = !isExisting && !deptId;
    setEmployeeNoError(noError);
    setRoleError(rError);
    setNameError(nError);
    setDeptError(dError);
    if (noError || rError || nError || dError) {
      return;
    }

    // --- 送信時点の DB の状態を必ず確認する ---
    setSaving(true);
    let existing: Awaited<ReturnType<typeof fetchPersonnelInfo>> | null = null;
    try {
      existing = await fetchPersonnelInfo(no, year);
    } catch (e) {
      // 404（存在しない）だけを「存在しない」として扱う。
      // DB 接続不可などのシステムエラーを新規追加として扱うと、
      // 誤った追加・上書きが発生するため、必ず中断する。
      if (!(e instanceof PersonnelNotFoundError)) {
        setSaving(false);
        if (!notifySystemError(e)) {
          message.error(apiErrorMessage(e, t("E_KADOU_093")));
        }
        return;
      }
      existing = null;
    } finally {
      setSaving(false);
    }

    if (existing) {
      // DB に既に存在する → 変更が無ければそのまま終了する
      const savedDeptId =
        (existing.department
          ? deptIdByName.get(existing.department)
          : undefined) ?? undefined;
      // NOTE: 登録済みの要員は所属を変更できないため、所属は比較対象に含めない
      const noChange =
        name.trim() === (existing.name ?? "").trim() &&
        (role.trim() || "要員") === ((existing.role ?? "").trim() || "要員");

      if (noChange) {
        // 入力内容を DB の値に揃えて「検索済み」状態に戻す
        setVerifiedNo(no);
        setVerifiedExists(true);
        // DB に存在する要員は所属を変更できない
        setDeptLocked(true);
        setOriginal({
          name: (existing.name ?? "").trim(),
          role: (existing.role ?? "").trim() || "要員",
          deptId: savedDeptId,
        });
        Modal.info({
          title: "変更内容がありません",
          content: t("I_KADOU_019", [no]),
          okText: "閉じる",
        });
        return;
      }
    }

    if (existing) {
      // DB に既に存在する → 更新してよいか確認する
      //
      // NOTE: 「検索済み（更新／削除ボタンが出る）」状態への切り替えは
      //       OK（更新する）を押したときだけ行う。ここで先に確定させると、
      //       キャンセルしても更新モードのまま残ってしまうため。
      Modal.confirm({
        title: "社員番号は既に登録されています",
        content: t("W_KADOU_044", [no, existing.name ?? ""]),
        okText: "更新する",
        cancelText: "キャンセル",
        onOk: () => {
          // DB の状態を検証結果として確定させる
          setVerifiedNo(no);
          setVerifiedExists(true);
          setDeptLocked(true);
          // 入力中の所属が未選択なら、DB の所属を引き継ぐ
          if (!deptId && existing?.department) {
            const dept = deptIdByName.get(existing.department);
            if (dept) setDeptId(dept);
          }
          void save(no, false);
        },
        // キャンセル：初期の登録（新規追加）状態を維持する。
        //         入力欄の内容と赤枠表示はそのまま残す。
        onCancel: () => {
          setVerifiedNo("");
          setVerifiedExists(false);
          setDeptLocked(false);
          setOriginal(null);
          setSaving(false);
        },
      });
      return;
    }

    // DB に存在しない（existing === null）
    //
    // NOTE: 更新モード（「更新する」ボタンが表示されている状態）で DB から消えている
    //       場合、他の利用者によって削除された可能性がある。このまま新規追加すると
    //       意図せずレコードが復活してしまうため、削除ボタンと同じ「見つかりません」
    //       エラーを表示して中止する（勝手に追加しない）。
    if (isExisting) {
      message.error(t("I_KADOU_006", [no]));
      setVerifiedNo("");
      setVerifiedExists(false);
      setDeptLocked(false);
      setOriginal(null);
      return;
    }

    // 新規登録モードで DB に存在しない → 確認ダイアログは出さず、そのまま新規追加する
    // （存在しない場合は「保存する」ボタンでの新規登録が既定の動作）
    setVerifiedNo(no);
    setVerifiedExists(false);
    void save(no, true);
  };

  /**
   * 一括読み込み：社員情報ファイル（Excel / CSV）を解析し、
   * バックエンドで事前検証（dryRun）してからプレビューを表示する。
   */
  const handleImportFile = async (file: File) => {
    setImporting(true);
    try {
      const parsed = await parsePersonnelFile(file);
      if (parsed.rows.length === 0) {
        message.error(t("E_KADOU_095", [file.name]));
        return;
      }

      setImportFileName(file.name);
      setImportSource(parsed.source);
      setImportWarnings(parsed.warnings);

      // E 列（所属部門）× N 列（労働関係所属地）で部門マスタを照合し、所属を確定する
      const resolved = parsed.rows.map(resolveImportDepartment);

      // 事前検証（DB へは書き込まない）
      const apiRows = toApiRows(resolved);
      let check: PersonnelImportApiResult;
      try {
        check = await importPersonnelRows(year, apiRows, {
          dryRun: true,
          opUser: operatorId,
        });
        setImportCheck(check);
        setImportRows(resolved);
      } catch (e) {
        if (e instanceof PersonnelImportAbortedError) {
          // 409 = ファイル全体中止。ここではダイアログを出さず、プレビューを開いて
          // 「取り込む」押下時に不備をまとめて確認させる。
          // バックエンドの不備メッセージは解析時の警告に合流させて一覧表示する。
          const backendWarnings = e.result.warnings;
          setImportCheck(e.result);
          setImportWarnings((prev) => [
            ...new Set([...prev, ...backendWarnings]),
          ]);
          setImportRows(resolved);
          return;
        }
        throw e;
      }
    } catch (e) {
      if (!notifySystemError(e)) {
        message.error(apiErrorMessage(e, t("E_KADOU_094")));
      }
    } finally {
      setImporting(false);
    }
  };

  /** 一括読み込み：プレビューを閉じる */
  const handleImportCancel = () => {
    setImportRows(null);
    setImportCheck(null);
    setImportWarnings([]);
    setImportFileName("");
    setImportSource("");
  };

  /**
   * 一括読み込み：プレビュー内容をバックエンドへ送信して DB を更新する。
   * 既存データと重複がある場合は「上書き」を指定して送信する。
   */
  const handleImportConfirm = async () => {
    if (!importRows) return;
    // ファイル内に社員番号の重複がある → どちらを正とするか決められないため
    // ファイル全体を中止する（项目管理画面と同じ扱い）
    if (importAborted) {
      message.error(t("W_KADOU_042"));
      return;
    }
    // 不備が 1 件でもあれば取り込まない（プレビュー画面で「取り込む」を無効化済み）
    if (importProblems.length > 0) return;
    const hasDuplicates = (importCheck?.duplicated ?? 0) > 0;
    setSubmittingImport(true);
    try {
      // 年度 + 社員番号で判定し、存在すれば更新・なければ追加する（バックエンド側で実施）
      const result = await importPersonnelRows(year, toApiRows(importRows), {
        overwrite: hasDuplicates,
        opUser: operatorId,
      });

      // 画面側（App の要員一覧）にも反映する
      onImport(importRows);

      // 取り込み結果（新規・更新の件数）を明示する
      Modal.success({
        title: "一括読み込みが完了しました",
        okText: "閉じる",
        content: (
          <Space size="large" wrap>
            <Text>
              新規{" "}
              <Text strong style={{ color: "#389e0d" }}>
                {result.added}
              </Text>{" "}
              件
            </Text>
            <Text>
              更新{" "}
              <Text strong style={{ color: "#d48806" }}>
                {result.updated}
              </Text>{" "}
              件
            </Text>
            {result.skipped > 0 && (
              <Text>
                スキップ{" "}
                <Text strong style={{ color: "#cf1322" }}>
                  {result.skipped}
                </Text>{" "}
                件
              </Text>
            )}
          </Space>
        ),
      });

      const warnings = [...importWarnings, ...result.warnings];
      if (result.skipped > 0 && warnings.length === 0) {
        warnings.push(t("I_KADOU_018", [result.skipped]));
      }
      if (warnings.length > 0) {
        message.warning(
          t("I_KADOU_017", [
            warnings.length,
            warnings[0],
            warnings.length > 1 ? " ほか" : "",
          ]),
        );
      }

      // 取り込み後の登録要員数を取り直す
      await reloadPersonnelCount();
      handleImportCancel();
    } catch (e) {
      if (e instanceof PersonnelImportAbortedError) {
        message.error(e.message);
        return;
      }
      if (!notifySystemError(e)) {
        message.error(apiErrorMessage(e, t("E_KADOU_094")));
      }
    } finally {
      setSubmittingImport(false);
    }
  };

  /**
   * 一括読み込み：ファイル内で重複している行（同じ社員番号が 2 行以上）。
   *
   * NOTE: バックエンドの結果（fileDuplicateLines / groups）を優先するが、
   *       バックエンドが未対応・未反映（aborted でも行番号が空）の場合に
   *       備えて、常に画面側でも検出しておく。行番号は「社員番号の重複」
   *       という同一基準で判定するため、両者の結果は一致する。
   */
  const importFileDuplicates = useMemo(() => {
    const empty = { lines: new Set<number>(), groups: [] as number[][] };
    if (!importRows || importRows.length === 0) return empty;

    // 画面側で検出（社員番号が同じ行を 2 行以上まとめる）
    // NOTE: 行番号は「プレビュー表での行番号」（row.line）を使う。
    //       バックエンドが返す fileDuplicateLines（こちらもプレビュー行番号）と
    //       比較できるよう、必ず row.line を使う。
    const grouped = new Map<string, number[]>();
    importRows.forEach((r, i) => {
      const key = (r.employeeNo ?? "").trim();
      if (!key) return;
      const lineNo = r.line ?? i + 1;
      const list = grouped.get(key) ?? [];
      list.push(lineNo);
      grouped.set(key, list);
    });
    const localGroups = Array.from(grouped.values())
      .filter((list) => list.length > 1)
      .sort((a, b) => a[0] - b[0]);
    const local = {
      lines: new Set(localGroups.flat()),
      groups: localGroups,
    };

    // バックエンドが行番号を返していればそちらを優先（行番号はプレビュー行番号）
    const fromApi = importCheck?.fileDuplicateLines;
    if (fromApi && fromApi.length > 0) {
      return {
        lines: new Set(fromApi),
        groups: (importCheck?.fileDuplicateGroups ?? []).map((g) => [...g]),
      };
    }
    return local;
  }, [importRows, importCheck]);

  /**
   * 一括読み込み：ファイル内重複により全体中止か。
   * バックエンドが中止を返した場合に加え、画面側でファイル内重複を
   * 検出した場合も中止扱いにする（1 件も登録しない）。
   */
  const importAborted =
    importCheck?.aborted === true || importFileDuplicates.lines.size > 0;

  /**
   * 一括読み込み：新規／更新の予定件数。
   *
   * NOTE: 件数はファイルの全行から数える（不備のある行も含む）。
   *       dryRun の added / updated は「取り込める行」だけを数えるため、
   *       不備があると 0 件になってしまう。既存データと一致する社員番号
   *       （duplicatedEmployeeNos）を更新、それ以外を新規として数える。
   */
  const importCounts = useMemo(() => {
    const rows = importRows ?? [];
    const updated = rows.filter((r) =>
      importDuplicatedNos.has(r.employeeNo),
    ).length;
    return { added: Math.max(0, rows.length - updated), updated };
  }, [importRows, importDuplicatedNos]);

  /**
   * 一括読み込み：取り込めない内容（1 件でもあれば取り込み不可）。
   *
   *   1) ファイル解析時の警告（必須項目の空欄など）
   *   2) 桁数・半角チェック（画面上の入力欄と同じ制限）
   *   3) 所属が未確定の行（E 列×N 列が部門マスタに一致しない）
   *   4) ファイル内の社員番号重複（どちらを正とするか決められない）
   *
   * NOTE: 既存データと重複する行（＝上書き）は所属を更新しないため、
   *       所属未確定でも取り込みは止めない。
   */
  const importProblems = useMemo(() => {
    if (!importRows) return [] as string[];
    const problems: string[] = [
      ...importWarnings,
      ...validatePersonnelImportRows(importRows),
    ];

    // 新規追加行は所属が必須。既存データの上書き行は所属を更新しないので不要
    importRows.forEach((r, index) => {
      if (r.departmentId) return;
      if (importDuplicatedNos.has(r.employeeNo)) return;
      if (importFileDuplicates.lines.has(r.line ?? index + 1)) return;
      problems.push(
        `${r.line ? `${r.line}行目：` : ""}社員番号「${r.employeeNo}」の所属を特定できません（所属部門「${
          r.departmentAlias ?? ""
        }」× 所属地「${r.workLocation ?? ""}」が部門マスタと一致しません）`,
      );
    });

    // NOTE: 「入力内容に不備が N 件あります」のような全体のまとめ文言は出さない。
    //       不備の内容は行ごとのメッセージ（バックエンド／画面の警告）で表示する。

    // 解析時の警告とバックエンドの不備が同じ内容のことがあるため重複を除く
    return Array.from(new Set(problems));
  }, [importRows, importWarnings, importDuplicatedNos, importFileDuplicates]);

  return (
    <div className="screen-page">
      {/* 画面ヘッダー */}
      <div className="screen-header">
        <div>
          <Title level={4} style={{ margin: 0 }}>
            {year}年度　要員情報
          </Title>
          <Text type="secondary">
            社員番号を入力すると、該当する要員の 役割・名前・所属 を表示します。
            役割・名前は編集できますが、所属は新規登録時のみ選択でき、
            変更は稼働表の「異動」で行います。
            存在しない社員番号は確認のうえで新規追加できます。
          </Text>
        </div>
      </div>

      {/* 社員情報（Excel / CSV）の一括読み込み（タイトルの下） */}
      <div className="personnel-header-side">
        <Space size={8} wrap align="center">
          <Text strong>社員情報</Text>
          <Upload
            accept={PERSONNEL_IMPORT_ACCEPT}
            showUploadList={false}
            multiple={false}
            disabled={importing}
            beforeUpload={(file) => {
              // サーバーへは送信せず、フロントのみで解析する（モック）
              void handleImportFile(file);
              return false;
            }}
          >
            <Button
              type="primary"
              icon={<UploadOutlined />}
              loading={importing}
            >
              一括読み込む
            </Button>
          </Upload>
        </Space>
        <Text type="secondary" className="personnel-import-hint">
          {PERSONNEL_IMPORT_FORMAT_HINT}
        </Text>
      </div>

      {/* 入力フォーム */}
      <Card
        title="要員情報"
        className="screen-card"
        extra={<Text type="secondary">{countMessage}</Text>}
      >
        <Space
          direction="vertical"
          style={{ width: "100%", maxWidth: 480 }}
          size="middle"
        >
          <div>
            <div className="form-label">社員番号（必須）</div>
            <Space.Compact style={{ width: "100%" }}>
              <Input
                placeholder="例：10001"
                value={employeeNo}
                maxLength={5}
                status={employeeNoError ? "error" : undefined}
                onChange={(e) => {
                  const next = e.target.value.slice(0, 5);
                  setEmployeeNo(next);
                  // 検索済みの社員番号と変わったら「確認済み」状態を解除する
                  // （＝ボタンが「保存する」に戻り、削除ボタンも隠れる）
                  if (next.trim() !== verifiedNo) {
                    setVerifiedNo("");
                    setVerifiedExists(false);
                  }
                }}
                onBlur={handleEmployeeNoBlur}
                onPressEnter={() => void handleLookup(employeeNo)}
              />
              <Button
                icon={<SearchOutlined />}
                loading={searching}
                onClick={() => void handleLookup(employeeNo)}
              >
                検索
              </Button>
            </Space.Compact>
            {employeeNoError && (
              <Text type="danger" style={{ fontSize: 12 }}>
                {employeeNoError}
              </Text>
            )}
          </div>
          <div>
            <div className="form-label">役割（必須）</div>
            <Input
              placeholder="例：T11E03"
              value={role}
              maxLength={6}
              status={roleError ? "error" : undefined}
              onChange={(e) => setRole(e.target.value.slice(0, 6))}
              onBlur={handleRoleBlur}
            />
            {roleError && (
              <Text type="danger" style={{ fontSize: 12 }}>
                {roleError}
              </Text>
            )}
          </div>
          <div>
            <div className="form-label">名前（必須）</div>
            <Input
              placeholder="例：山田 花子"
              value={name}
              maxLength={20}
              status={nameError ? "error" : undefined}
              onChange={(e) => setName(e.target.value.slice(0, 20))}
              onBlur={handleNameBlur}
              onPressEnter={handleSubmit}
            />
            {nameError && (
              <Text type="danger" style={{ fontSize: 12 }}>
                {nameError}
              </Text>
            )}
          </div>
          <div>
            <div className="form-label">所属（必須）</div>
            {/*
              検索（または社員番号変更時の自動検索）で DB に存在した要員は
              所属の変更を禁止してグレーアウトする。
              DB に存在しない社員番号の場合は、新規登録のため選択できる。
            */}
            <Select
              placeholder={
                loadingDepartments ? "所属を読み込み中..." : "所属を選択"
              }
              value={deptId}
              onChange={handleDeptChange}
              loading={loadingDepartments}
              notFoundContent={
                loadingDepartments
                  ? "読み込み中..."
                  : "部門が登録されていません"
              }
              options={departments.map((d) => ({
                value: d.departmentId,
                label: departmentLabelOf(departments, d.departmentId),
              }))}
              disabled={deptLocked}
              status={!deptLocked && deptError ? "error" : undefined}
              style={{ width: "100%" }}
            />
            {!deptLocked && !loadingDepartments && departments.length === 0 && (
              <Text
                type="danger"
                style={{ fontSize: 12, marginTop: 4, display: "block" }}
              >
                {departmentsError ? t("E_KADOU_088") : t("E_KADOU_089")}
              </Text>
            )}
            {!deptLocked && deptError && (
              <Text type="danger" style={{ fontSize: 12 }}>
                所属を選択してください。
              </Text>
            )}
            {deptLocked && (
              <Text type="secondary" style={{ fontSize: 12 }}>
                所属は稼働表の「異動」でのみ変更できます。
              </Text>
            )}
          </div>

          <Space wrap>
            <Button
              type={isExisting && !isDirty ? "default" : "primary"}
              icon={<CheckOutlined />}
              loading={saving}
              onClick={() => void handleSubmit()}
            >
              {isExisting ? "更新" : "保存"}
            </Button>
            <Button type="primary" onClick={handleReset}>
              クリア
            </Button>
            {isExisting && (
              <Button danger icon={<DeleteOutlined />} onClick={handleDelete}>
                削除
              </Button>
            )}
          </Space>
        </Space>
      </Card>

      {/* 一括読み込み：件数サマリと「取り込めない内容」だけを表示する */}
      <Modal
        open={importRows !== null}
        title="社員情報の一括読み込み"
        okText="取り込む"
        cancelText="中止"
        confirmLoading={submittingImport}
        okButtonProps={{
          // 中止（ファイル内重複など）の場合は 1 件も取り込めないため押せないようにする
          disabled: importProblems.length > 0 || importAborted,
        }}
        onOk={() => void handleImportConfirm()}
        onCancel={handleImportCancel}
        width={560}
      >
        {importRows && (
          <Space direction="vertical" style={{ width: "100%" }} size="middle">
            <Text type="secondary">
              {importFileName}（{importSource}）
            </Text>
            <Space size="large" wrap>
              <Text>
                総件数 <Text strong>{importRows.length}</Text> 件
              </Text>
              <Text>
                新規予定{" "}
                <Text strong style={{ color: "#389e0d" }}>
                  {importCounts.added}
                </Text>{" "}
                件
              </Text>
              <Text>
                更新予定{" "}
                <Text strong style={{ color: "#d48806" }}>
                  {importCounts.updated}
                </Text>{" "}
                件
              </Text>
            </Space>

            {importProblems.length > 0 ? (
              // NOTE: 「不備が N 件あります」のようなまとめ文言は出さず、
              //       行ごとのエラー内容だけを表示する。
              <Alert
                type="error"
                showIcon
                description={
                  <div style={{ maxHeight: 300, overflow: "auto" }}>
                    <ul style={{ margin: 0, paddingLeft: 18 }}>
                      {importProblems.map((p) => (
                        <li key={p}>{p}</li>
                      ))}
                    </ul>
                    <Text
                      type="danger"
                      style={{
                        display: "block",
                        marginTop: 8,
                        paddingTop: 8,
                        borderTop: "1px solid #f0f0f0",
                        fontSize: 12,
                      }}
                    >
                      ファイルを修正してから、もう一度取り込んでください（このままでは取り込めません）。
                    </Text>
                  </div>
                }
              />
            ) : (
              <Alert
                type="info"
                showIcon
                message="取り込み可能です"
                description={
                  importCounts.updated > 0
                    ? `社員番号が既に登録されている行（${importCounts.updated} 件）は 名前・役割 を更新し（所属は変更しません）、残りの ${importCounts.added} 件は新規追加します。中止した場合は 1 件も反映されません。`
                    : `「取り込む」を押すと ${importCounts.added} 件を DB に反映します。中止した場合は 1 件も反映されません。`
                }
              />
            )}
          </Space>
        )}
      </Modal>

      {/* 削除確認：対象の社員と、当年度の稼働データも削除される旨を表示する */}
      <Modal
        open={deleteTarget !== null}
        title="要員の削除"
        okText="削除"
        cancelText="キャンセル"
        okButtonProps={{ danger: true }}
        confirmLoading={deleting}
        onOk={() => void handleDeleteConfirmed()}
        onCancel={() => {
          setDeleteTarget(null);
        }}
        width={420}
      >
        <div>
          <div style={{ marginBottom: 8, fontWeight: 600 }}>
            社員番号「{deleteTarget?.employeeNo}」
            {deleteTarget?.name ? `（${deleteTarget.name}）` : ""}{" "}
            を削除します。
          </div>
          {t("W_KADOU_045")}
        </div>
      </Modal>
    </div>
  );
};

export default PersonnelInfoScreen;
