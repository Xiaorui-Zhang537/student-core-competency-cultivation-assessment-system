import com.github.pagehelper.Page;
import com.github.pagehelper.PageInfo;
class PageMetadataProbe {
  public static void main(String... args) {
    for (int count : new int[]{12,6,0}) {
      Page<Integer> p = new Page<>(2,10);
      p.setReasonable(true); p.setTotal(count);
      for(int i=(p.getPageNum()-1)*10;i<Math.min(p.getPageNum()*10,count);i++) p.add(i);
      PageInfo<Integer> info=new PageInfo<>(p);
      System.out.printf("requested=2 total=%d effective=%d size=%d pages=%d rows=%d%n",info.getTotal(),info.getPageNum(),info.getPageSize(),info.getPages(),info.getList().size());
    }
  }
}
