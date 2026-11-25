/** PAP-2370: fixed SQL correlated to learning_spaces alias s.
 * All applicable immutable TV versions can be published/reverted later.
 */
export const learningSpaceTvReferenceCountSql=`(SELECT count(*) FROM pinoria_tv_config_versions v
 WHERE v.config_kind='SPATIAL' AND v.scope_key IN ('DEFAULT','CENTER:'||s.center_id)
 AND EXISTS (SELECT 1 FROM json_each(v.payload_json,'$.areas') area
   JOIN json_each(CASE WHEN area.type='object' THEN area.value ELSE '{}' END,'$.learningSpaceCodes') j
   WHERE j.type='text' AND j.atom=s.code))`;
export const learningSpaceReferenceCountSql=`(
 (SELECT count(*) FROM running_classes r WHERE r.learning_space_id=s.id)
 + (SELECT count(*) FROM sessions x WHERE x.learning_space_id=s.id)
 + (SELECT count(*) FROM workforce_staff_duty_instances d WHERE d.target_id=s.id)
 + (SELECT count(*) FROM workforce_staff_duty_instance_sources d WHERE d.learning_space_id=s.id)
 + (SELECT count(*) FROM legacy_id_mappings m WHERE m.canonical_id=s.id)
 + ${learningSpaceTvReferenceCountSql}
)`;
