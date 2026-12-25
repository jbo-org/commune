# Staged UNIX output files

Assemble one UNIX libc profile, `posix.jbo`, caller settings and
`open.jbo`. Set `stageenabled` to permit creating the stage,
`stagetarget` to the intended destination and `stagetemplate` to a
trusted writable path in the destination directory ending in six
literal X characters. A successful open sets `stageready` and returns
a writable stdio handle in `stagefile`. The temporary file starts
with private permissions.

Check the return values of writes. Set `stagecommit` after all input
and output checks pass, then assemble `finish.jbo` for every open
attempt. Finish flushes, syncs and closes before publishing through a
hard link. An existing target causes publication to fail. The target
becomes visible at the successful link, and `stagepublished` records
that outcome. `stageclean` reports whether temporary-name cleanup
succeeded. The destination filesystem must support hard links. File
contents are synced before publication. Durability of the directory
entry across power loss depends on the filesystem because the
directory is outside this API's sync scope.
