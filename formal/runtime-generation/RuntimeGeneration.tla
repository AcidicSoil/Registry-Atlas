----------------------- MODULE RuntimeGeneration -----------------------
EXTENDS TLC

CONSTANTS EarlyPublish, ReReadDetails, PrunePrevious
ASSUME /\ EarlyPublish \in BOOLEAN
       /\ ReReadDetails \in BOOLEAN
       /\ PrunePrevious \in BOOLEAN

VARIABLES stage, installed, switched, manifest, clientPin, clientCore, clientDetails
vars == <<stage, installed, switched, manifest, clientPin, clientCore, clientDetails>>

Assets == {"core", "details"}
GenerationAssets(generation) == {<<generation, asset>> : asset \in Assets}

Init ==
  /\ stage = "start"
  /\ installed = GenerationAssets("old")
  /\ switched = FALSE
  /\ manifest = "old"
  /\ clientPin = "none"
  /\ clientCore = "none"
  /\ clientDetails = "none"

StageCore ==
  /\ stage = "start"
  /\ stage' = "core"
  /\ UNCHANGED <<installed, switched, manifest, clientPin, clientCore, clientDetails>>

StageDetails ==
  /\ stage = "core"
  /\ stage' = "both"
  /\ UNCHANGED <<installed, switched, manifest, clientPin, clientCore, clientDetails>>

InstallGeneration ==
  /\ stage = "both"
  /\ ~ (GenerationAssets("new") \subseteq installed)
  /\ installed' = installed \cup GenerationAssets("new")
  /\ UNCHANGED <<stage, switched, manifest, clientPin, clientCore, clientDetails>>

SwitchManifest ==
  /\ ~switched
  /\ (IF EarlyPublish THEN stage = "core" ELSE GenerationAssets("new") \subseteq installed)
  /\ switched' = TRUE
  /\ manifest' = "new"
  /\ UNCHANGED <<stage, installed, clientPin, clientCore, clientDetails>>

PrunePreviousAsset ==
  /\ PrunePrevious
  /\ manifest = "new"
  /\ GenerationAssets(manifest) \subseteq installed
  /\ \E asset \in GenerationAssets("old") \cap installed:
       installed' = installed \ {asset}
  /\ UNCHANGED <<stage, switched, manifest, clientPin, clientCore, clientDetails>>

PinManifest ==
  /\ clientPin = "none"
  /\ clientPin' = manifest
  /\ UNCHANGED <<stage, installed, switched, manifest, clientCore, clientDetails>>

ReadCore ==
  /\ clientPin # "none"
  /\ clientCore = "none"
  /\ <<clientPin, "core">> \in installed
  /\ clientCore' = clientPin
  /\ UNCHANGED <<stage, installed, switched, manifest, clientPin, clientDetails>>

ReadDetails ==
  /\ clientPin # "none"
  /\ clientDetails = "none"
  /\ LET target == IF ReReadDetails THEN manifest ELSE clientPin
     IN /\ <<target, "details">> \in installed
        /\ clientDetails' = target
  /\ UNCHANGED <<stage, installed, switched, manifest, clientPin, clientCore>>

Next == StageCore \/ StageDetails \/ InstallGeneration \/ SwitchManifest
     \/ PrunePreviousAsset \/ PinManifest \/ ReadCore \/ ReadDetails

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ stage \in {"start", "core", "both"}
  /\ installed \subseteq {"old", "new"} \X Assets
  /\ switched \in BOOLEAN
  /\ manifest \in {"old", "new"}
  /\ clientPin \in {"none", "old", "new"}
  /\ clientCore \in {"none", "old", "new"}
  /\ clientDetails \in {"none", "old", "new"}

ManifestReady == GenerationAssets(manifest) \subseteq installed
ClientConsistent == clientCore = "none" \/ clientDetails = "none" \/ clientCore = clientDetails
PendingDetailsAvailable ==
  clientCore = "none" \/ clientDetails # "none" \/ <<clientCore, "details">> \in installed
========================================================================
