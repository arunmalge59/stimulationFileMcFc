"""Compare two Stimulation workbooks cell by cell (values, formulas, formats, colours).
Usage: python tools/compare_xlsx.py old_python_output.xlsx new_node_output.xlsx  (needs: pip install openpyxl)"""
import sys, openpyxl
a=openpyxl.load_workbook(sys.argv[1]).worksheets[0]; b=openpyxl.load_workbook(sys.argv[2]).worksheets[0]
print("sheet",a.title,b.title,"| dims",a.dimensions,b.dimensions,"| filter",a.auto_filter.ref,b.auto_filter.ref)
def sty(c):
    f=c.fill.fgColor.rgb if c.fill.fill_type else None
    return (c.number_format, f, c.font.name, c.font.sz, bool(c.font.b), (c.font.color.rgb if c.font.color and isinstance(c.font.color.rgb,str) else None),
            c.alignment.horizontal, c.alignment.vertical, c.border.left.style, c.border.top.style)
bad={"value":0,"style":0}; ex=[]
for r in range(1,max(a.max_row,b.max_row)+1):
    for c in range(1,max(a.max_column,b.max_column)+1):
        x,y=a.cell(r,c),b.cell(r,c)
        vx,vy=x.value,y.value
        if isinstance(vx,(int,float)) and isinstance(vy,(int,float)): same=abs(vx-vy)<1e-9
        else: same=vx==vy
        if not same:
            bad["value"]+=1
            if len(ex)<6: ex.append((x.coordinate,vx,vy))
        elif sty(x)!=sty(y) and (vx is not None or x.has_style):
            bad["style"]+=1
            if len(ex)<12: ex.append(("STYLE",x.coordinate,sty(x),sty(y)))
print("mismatches",bad); [print(" ",e) for e in ex]
wa={k:round(v.width,1) for k,v in a.column_dimensions.items() if v.width}; wb_={k:round(v.width,1) for k,v in b.column_dimensions.items() if v.width}
print("widths equal:",all(abs(wa.get(k,13)-wb_.get(k,13))<0.3 for k in set(wa)|set(wb_)))
