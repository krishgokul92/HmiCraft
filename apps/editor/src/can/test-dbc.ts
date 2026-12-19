/** A small DBC written for the CAN tests. */
export const DBC = `VERSION ""

BU_: Body Cluster

BO_ 291 VehicleStatus: 8 Body
 SG_ VehSpd_Kph : 0|16@1+ (0.01,0) [0|655.35] "km/h" Cluster
 SG_ Gear : 16|3@1+ (1,0) [0|7] "" Cluster

BO_ 944 BodyStatus: 2 Body
 SG_ DoorOpen_FL : 0|1@1+ (1,0) [0|1] "" Cluster
 SG_ DoorOpen_FR : 1|1@1+ (1,0) [0|1] "" Cluster

BO_ 801 ClimateCmd: 2 Cluster
 SG_ TempSet : 0|8@1+ (0.5,-40) [16|32] "degC" Body

BA_ "GenMsgCycleTime" BO_ 291 100;
BA_ "GenMsgCycleTime" BO_ 944 200;
BA_ "GenMsgCycleTime" BO_ 801 0;
VAL_ 291 Gear 0 "P" 1 "R" 2 "N" 3 "D" ;
`;
