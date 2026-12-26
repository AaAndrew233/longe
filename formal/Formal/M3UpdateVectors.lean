import Formal.M3Update
import Formal.ExhaustiveDomain
import Formal.VectorKit

namespace Formal.M3Update

instance : FiniteDomain PackageKind where
  all := [.skill, .tutorial]
  complete := by intro k; cases k <;> simp

instance : FiniteDomain Integrity where
  all := [.allOk, .badSigOrSource, .badDigest, .badFormat, .badAssets, .badGrid]
  complete := by intro i; cases i <;> simp

def kindName : PackageKind → String
  | .skill => "skill"
  | .tutorial => "tutorial"

def integrityName : Integrity → String
  | .allOk => "allOk"
  | .badSigOrSource => "badSigOrSource"
  | .badDigest => "badDigest"
  | .badFormat => "badFormat"
  | .badAssets => "badAssets"
  | .badGrid => "badGrid"

def outcomeName : UpdateOutcome → String
  | .activate => "activate"
  | .awaitPermissionConfirm => "awaitPermissionConfirm"
  | .reject => "reject"
  | .rollback => "rollback"

def basisName : BasisLookup → String
  | .exactActive => "exactActive"
  | .exactArchived => "exactArchived"
  | .missingGap => "missingGap"

def progressName : TransferProgress → String
  | .notStarted => "notStarted"
  | .partialDone => "partial"
  | .complete => "complete"

def evaluateVectors : List String :=
  exhaustiveVectors (α := PackageKind × Integrity × Bool × Bool × Bool × Bool)
    fun (k, integ, addsPerm, permConf, accepted, interrupted) =>
      let inp : UpdateInput := ⟨k, integ, addsPerm, permConf, accepted, interrupted⟩
      let out := evaluateUpdate inp
      let activeAfter := applyUpdate 1 2 inp
      vec "evaluate"
        (String.intercalate "-" [kindName k, integrityName integ, boolJson addsPerm,
          boolJson permConf, boolJson accepted, boolJson interrupted])
        [("kind", strJson (kindName k)),
         ("integrity", strJson (integrityName integ)),
         ("addsPermissionOrEgress", boolJson addsPerm),
         ("permissionConfirmed", boolJson permConf),
         ("userAccepted", boolJson accepted),
         ("interrupted", boolJson interrupted)]
        (strJson (outcomeName out ++ "/" ++ toString activeAfter))

example : evaluateVectors.length = exhaustiveCard (PackageKind × Integrity × Bool × Bool × Bool × Bool) :=
  exhaustiveVectors_length _

def permissionVectors : List String :=
  exhaustiveVectors (α := Bool × Bool × Bool) fun (granted, req, restored) =>
    vec "permission"
      (String.intercalate "-" [boolJson granted, boolJson req, boolJson restored])
      [("toolGranted", boolJson granted),
       ("versionRequiresPerm", boolJson req),
       ("restoredOld", boolJson restored)]
      (boolJson (effectivePermission granted req restored))

example : permissionVectors.length = exhaustiveCard (Bool × Bool × Bool) := exhaustiveVectors_length _

def basisVectors : List String :=
  exhaustiveVectors (α := Bool × Bool) fun (matchesActive, matchesArchived) =>
    vec "basis"
      (boolJson matchesActive ++ "-" ++ boolJson matchesArchived)
      [("matchesActive", boolJson matchesActive),
       ("matchesArchived", boolJson matchesArchived)]
      (strJson (basisName (resolveTaskBasis matchesActive matchesArchived)))

example : basisVectors.length = exhaustiveCard (Bool × Bool) := exhaustiveVectors_length _

def progressVectors : List String :=
  ([0, 1, 2].flatMap fun approved =>
    [0, 1, 2].map fun total =>
      vec "progress"
        (toString approved ++ "-" ++ toString total)
        [("approved", toString approved), ("total", toString total)]
        (strJson (progressName (computeProgress approved total))))

def vectorFile : VectorFile :=
  { fileName := "m3-update-vectors.json"
    vectors := evaluateVectors ++ permissionVectors ++ basisVectors ++ progressVectors }

end Formal.M3Update
