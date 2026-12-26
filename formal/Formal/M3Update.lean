/-
Workbench R-14, R-62, S-22 (#47) and R-61, S-28 (#46).
Independent skill & tutorial package update, fault rollback, authority monotonicity
after tool revocation, old-task basis gap reporting, protected asset preservation,
and single-document transfer partial completion.

实现到模型的映射表

| 实现（`runtime/workbench/Longe.Agent/M3Update.cs` / `M3Transfer.cs`） | 模型 |
| --- | --- |
| `PackageKind` | `PackageKind` |
| `PackageIntegrity` | `Integrity` |
| `UpdateDecisionInput` / `M3UpdateRules.Evaluate` | `evaluateUpdate` |
| `UpdateOutcome` | `UpdateOutcome` |
| `M3UpdateRules.ApplyVersion` | `applyUpdate` |
| `M3UpdateRules.EffectivePermission` | `effectivePermission` |
| `M3UpdateRules.ResolveTaskBasis` | `resolveTaskBasis` |
| `M3UpdateRules.PreserveAssets` | `updateAssets` |
| `M3TransferRules.ComputeProgress` | `computeProgress` |

方向前提

* ECDSA P-256 签名算法、SHA-256 文件摘要、安全路径校验、八格判定表逐格比对与原子落盘由
  `M3UpdateService` 及 `tests/Longe.Agent.Tests/M3UpdateTests.cs` 验证。
* 四轴权限、D-24 链接规则、D-22 字节格式保真与防污染由 `M3TransferService` 及
  `tests/Longe.Agent.Tests/M3TransferTests.cs` 验证。
-/
namespace Formal.M3Update

inductive PackageKind where
  | skill
  | tutorial
  deriving DecidableEq

/-- Collapsed integrity/compatibility gate covering every #47 fault injection. -/
inductive Integrity where
  | allOk
  | badSigOrSource
  | badDigest
  | badFormat
  | badAssets
  | badGrid
  deriving DecidableEq

inductive UpdateOutcome where
  | activate
  | awaitPermissionConfirm
  | reject
  | rollback
  deriving DecidableEq

structure UpdateInput where
  kind : PackageKind
  integrity : Integrity
  addsPermissionOrEgress : Bool
  permissionConfirmed : Bool
  userAccepted : Bool
  interrupted : Bool
  deriving DecidableEq

/-- R-62. Any integrity/compatibility/grid failure or user rejection keeps the active version.
New permissions or egress require separate confirmation before switching. Switch interruption
rolls back to the previous usable version. -/
def evaluateUpdate (inp : UpdateInput) : UpdateOutcome :=
  if inp.integrity != .allOk then .reject
  else if !inp.userAccepted then .reject
  else if inp.addsPermissionOrEgress && !inp.permissionConfirmed then .awaitPermissionConfirm
  else if inp.interrupted then .rollback
  else .activate

def applyUpdate (activeVersion candidateVersion : Nat) (inp : UpdateInput) : Nat :=
  match evaluateUpdate inp with
  | .activate => candidateVersion
  | _ => activeVersion

/-- R-62. Revoking tool authorization dominates even if the user restores an older version. -/
def effectivePermission (toolGranted versionRequiresPerm _restoredOld : Bool) : Bool :=
  toolGranted && versionRequiresPerm

inductive BasisLookup where
  | exactActive
  | exactArchived
  | missingGap
  deriving DecidableEq

/-- R-14, R-62. Look up a task's pinned original basis; never substitute the active version. -/
def resolveTaskBasis (matchesActive matchesArchived : Bool) : BasisLookup :=
  if matchesActive then .exactActive
  else if matchesArchived then .exactArchived
  else .missingGap

structure ProtectedAssets where
  customContent : Nat
  oldTasks : Nat
  completedExercises : Nat
  projectDecisions : Nat
  deriving DecidableEq

def updateAssets (assets : ProtectedAssets) (_inp : UpdateInput) : ProtectedAssets := assets

inductive TransferProgress where
  | notStarted
  | partialDone
  | complete
  deriving DecidableEq

/-- R-61. Two candidates with only one approved must report partial, never complete. -/
def computeProgress (approved total : Nat) : TransferProgress :=
  if total == 0 || approved == 0 then .notStarted
  else if approved < total then .partialDone
  else .complete

theorem bad_integrity_always_rejects (inp : UpdateInput) (h : inp.integrity ≠ .allOk) :
    evaluateUpdate inp = .reject := by
  cases hi : inp.integrity <;> simp_all [evaluateUpdate]

theorem unaccepted_always_rejects (inp : UpdateInput) (h : inp.userAccepted = false) :
    evaluateUpdate inp = .reject := by
  cases hi : inp.integrity <;> simp [evaluateUpdate, hi, h]

theorem new_permission_requires_separate_confirm (inp : UpdateInput)
    (hi : inp.integrity = .allOk) (hu : inp.userAccepted = true)
    (hp : inp.addsPermissionOrEgress = true) (hc : inp.permissionConfirmed = false) :
    evaluateUpdate inp = .awaitPermissionConfirm := by
  simp [evaluateUpdate, hi, hu, hp, hc]

theorem interrupted_switch_rolls_back (inp : UpdateInput)
    (hi : inp.integrity = .allOk) (hu : inp.userAccepted = true)
    (hp : inp.addsPermissionOrEgress = false ∨ inp.permissionConfirmed = true)
    (hf : inp.interrupted = true) :
    evaluateUpdate inp = .rollback := by
  rcases hp with h | h <;> simp [evaluateUpdate, hi, hu, h, hf]

theorem activate_requires_all_guards (inp : UpdateInput)
    (h : evaluateUpdate inp = .activate) :
    inp.integrity = .allOk ∧
    inp.userAccepted = true ∧
    (inp.addsPermissionOrEgress = false ∨ inp.permissionConfirmed = true) ∧
    inp.interrupted = false := by
  cases hi : inp.integrity <;>
  cases hu : inp.userAccepted <;>
  cases hp : inp.addsPermissionOrEgress <;>
  cases hc : inp.permissionConfirmed <;>
  cases hf : inp.interrupted <;>
  simp_all [evaluateUpdate]

theorem non_activate_preserves_version (active candidate : Nat) (inp : UpdateInput)
    (h : evaluateUpdate inp ≠ .activate) :
    applyUpdate active candidate inp = active := by
  cases he : evaluateUpdate inp <;> simp_all [applyUpdate]

theorem revoked_tool_never_restored_on_rollback (versionRequiresPerm restoredOld : Bool) :
    effectivePermission false versionRequiresPerm restoredOld = false := by
  simp [effectivePermission]

theorem rollback_ignores_restored_flag (toolGranted versionRequiresPerm : Bool) :
    effectivePermission toolGranted versionRequiresPerm true =
    effectivePermission toolGranted versionRequiresPerm false := rfl

theorem missing_basis_never_substitutes_active :
    resolveTaskBasis false false = .missingGap := rfl

theorem archived_basis_never_substitutes_active :
    resolveTaskBasis false true = .exactArchived := rfl

theorem update_preserves_all_protected_assets (assets : ProtectedAssets) (inp : UpdateInput) :
    updateAssets assets inp = assets := rfl

theorem partial_never_reports_complete (approved total : Nat)
    (hpos : 0 < approved) (hlt : approved < total) :
    computeProgress approved total = .partialDone := by
  have ht : total ≠ 0 := by omega
  have ha : approved ≠ 0 := by omega
  simp [computeProgress, ht, ha, hlt]

theorem zero_approved_not_complete (total : Nat) :
    computeProgress 0 total ≠ .complete := by
  simp [computeProgress]

end Formal.M3Update
