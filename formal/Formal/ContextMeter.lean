/-
工作台 S-11 / R-10 (#309)。只证明基准能否复用、增量和输入预算的关系。
提供方报告的真实性、请求前缀比较、分项展示和日志边界另由协议与回放检查。
- 同一来源、模型、已计入内容，且没有整理或撤销，才可沿用最近一次成功输入。
- 输入上限和输出预留分别由快照给出，换算占用不能挤掉回复空间。
-/
namespace Formal.ContextMeter

structure Match where
  sameRoute : Bool
  sameModel : Bool
  samePrefix : Bool
  compacted : Bool
  revoked : Bool

def reusable (m : Match) (reported : Nat) : Bool :=
  m.sameRoute && m.sameModel && m.samePrefix && !m.compacted && !m.revoked && reported > 0

def used (m : Match) (reported whole added : Nat) : Nat :=
  if reusable m reported then reported + added else whole

def fits (input limit reserve capacity : Nat) : Bool :=
  decide (input ≤ limit ∧ input + reserve ≤ capacity)

theorem changed_discards_report (m : Match) (reported whole added : Nat)
    (changed : m.sameRoute = false ∨ m.sameModel = false ∨ m.samePrefix = false ∨
               m.compacted = true ∨ m.revoked = true) : used m reported whole added = whole := by
  rcases changed with h | h | h | h | h <;> simp [used, reusable, h]

theorem missing_uses_whole (m : Match) (whole added : Nat) : used m 0 whole added = whole := by
  simp [used, reusable]

theorem anchored_counts_delta (m : Match) (reported a b x y : Nat) (h : reusable m reported)
    (more : x ≤ y) : used m reported a x ≤ used m reported b y := by
  simp [used, h, more]

theorem fits_preserves_reply (input limit reserve capacity : Nat)
    (h : fits input limit reserve capacity) : input + reserve ≤ capacity := by
  exact (of_decide_eq_true h).2

/-- S-12 / R-10 (#311). A compacted input contains only its most recent clock.
The active tool set, not the historical permission, governs platform disclosure. -/
def clockProjection (visible compressed latest command : Bool) : String :=
  if !visible || (compressed && !latest) then "omit"
  else if command then "platform" else "time"

theorem compact_drops_old_clock (visible command : Bool) :
    clockProjection visible true false command = "omit" := by simp [clockProjection]

theorem no_command_no_platform (visible compressed latest : Bool) :
    clockProjection visible compressed latest false ≠ "platform" := by
  unfold clockProjection
  split <;> decide

end Formal.ContextMeter
